// AlunSensors: tiny hardware-sensor helper for the Alun app.
// Reads sensors with LibreHardwareMonitorLib (MPL-2.0, https://github.com/LibreHardwareMonitor/LibreHardwareMonitor)
// and serves them as JSON on http://127.0.0.1:8786/sensors (this PC only).
// Sensors are only read while something is asking for them, so it is idle otherwise.

using System.Diagnostics;
using System.Net;
using System.Security.Principal;
using System.Text;
using System.Text.Json;
using LibreHardwareMonitor.Hardware;
using Microsoft.Win32;

const string AppName = "AlunSensors";
const string Version = "1.1.4";
const int Port = 8786;

// Anything that goes wrong is written next to the exe (Program Files: only administrators can change it), so a
// helper that "installed but does not run" on someone's PC leaves a reason behind instead of dying silently.
string logPath = Path.Combine(Path.GetDirectoryName(Environment.ProcessPath) ?? ".", "helper.log");
void Log(string msg)
{
    try
    {
        if (File.Exists(logPath) && new FileInfo(logPath).Length > 64 * 1024) File.Delete(logPath);
        File.AppendAllText(logPath, $"{DateTime.Now:yyyy-MM-dd HH:mm:ss} {msg}{Environment.NewLine}");
    }
    catch { }
}
AppDomain.CurrentDomain.UnhandledException += (_, e) => Log("unhandled: " + e.ExceptionObject);
TaskScheduler.UnobservedTaskException += (_, e) => { Log("task: " + e.Exception); e.SetObserved(); };

using var mutex = new Mutex(true, "Global\\AlunSensorsHelper", out bool first);
if (!first) return; // already running
Log($"starting v{Version}");

var fpsMon = new FpsMonitor();

var computer = new Computer
{
    IsCpuEnabled = true,
    IsGpuEnabled = true,
    IsMemoryEnabled = true,
    IsMotherboardEnabled = true,
    IsControllerEnabled = true,
    // Off on purpose: LibreHardwareMonitor's network watcher throws on a background thread when an adapter vanishes
    // (sleep, VPN, Wi-Fi off), which kills the whole process. Alun reads network speed itself.
    IsNetworkEnabled = false,
    IsStorageEnabled = true,
};
// Hardware is opened in the background: on some laptops this takes many seconds (or hangs on a driver), and the
// web endpoint must answer meanwhile so Alun can see that the helper is alive.
var gate = new object();
bool hwReady = false;
new Thread(() =>
{
    try { lock (gate) { computer.Open(); } Log("hardware opened"); }
    catch (Exception ex) { Log("computer.Open failed: " + ex.Message); /* keep going: some hardware groups may fail without driver/admin */ }
    hwReady = true;
}) { IsBackground = true, Name = "AlunHwOpen" }.Start();

bool isAdmin = false;
try
{
    using var id = WindowsIdentity.GetCurrent();
    isAdmin = new WindowsPrincipal(id).IsInRole(WindowsBuiltInRole.Administrator);
}
catch { }

bool PawnIoInstalled()
{
    try
    {
        using var key = Registry.LocalMachine.OpenSubKey(@"SYSTEM\CurrentControlSet\Services\PawnIO");
        if (key != null) return true;
    }
    catch { }
    try
    {
        var pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
        return File.Exists(Path.Combine(pf, "PawnIO", "PawnIO.sys"));
    }
    catch { return false; }
}

string Unit(SensorType t) => t switch
{
    SensorType.Voltage => "V",
    SensorType.Current => "A",
    SensorType.Power => "W",
    SensorType.Clock => "MHz",
    SensorType.Temperature => "°C",
    SensorType.Load => "%",
    SensorType.Frequency => "Hz",
    SensorType.Fan => "RPM",
    SensorType.Flow => "L/h",
    SensorType.Control => "%",
    SensorType.Level => "%",
    SensorType.Data => "GB",
    SensorType.SmallData => "MB",
    SensorType.Throughput => "B/s",
    SensorType.TimeSpan => "s",
    SensorType.Energy => "mWh",
    SensorType.Noise => "dBA",
    SensorType.Humidity => "%",
    _ => "",
};

long lastUpdate = 0;
byte[] cached = Array.Empty<byte>();

void UpdateHardware(IHardware hw)
{
    try { hw.Update(); } catch { }
    foreach (var sub in hw.SubHardware) UpdateHardware(sub);
}

void WriteHardware(Utf8JsonWriter w, IHardware hw)
{
    foreach (var s in hw.Sensors)
    {
        if (s.Value is not float v || float.IsNaN(v) || float.IsInfinity(v)) continue;
        w.WriteStartObject();
        w.WriteString("hw", hw.Name);
        w.WriteString("hwType", hw.HardwareType.ToString());
        w.WriteString("type", s.SensorType.ToString());
        w.WriteString("name", s.Name);
        w.WriteNumber("value", Math.Round(v, 2));
        w.WriteString("unit", Unit(s.SensorType));
        w.WriteEndObject();
    }
    foreach (var sub in hw.SubHardware) WriteHardware(w, sub);
}

byte[] Snapshot()
{
    lock (gate)
    {
        var now = Stopwatch.GetTimestamp();
        // refresh at most every ~700 ms no matter how many callers (400 ms while an FPS widget is shown)
        if (cached.Length == 0 || (now - lastUpdate) * 1000 / Stopwatch.Frequency > (fpsMon.Running ? 400 : 700))
        {
            foreach (var hw in computer.Hardware) UpdateHardware(hw);
            using var ms = new MemoryStream();
            using (var w = new Utf8JsonWriter(ms))
            {
                w.WriteStartObject();
                w.WriteString("app", AppName);
                w.WriteString("version", Version);
                w.WriteBoolean("admin", isAdmin);
                w.WriteBoolean("pawnio", PawnIoInstalled());
                w.WriteBoolean("ready", hwReady);
                w.WriteNumber("ts", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
                w.WriteStartArray("sensors");
                foreach (var hw in computer.Hardware) WriteHardware(w, hw);
                w.WriteEndArray();
                w.WriteBoolean("fpsOn", fpsMon.Running);
                if (fpsMon.Error != null) w.WriteString("fpsError", fpsMon.Error);
                var f = fpsMon.Get();
                if (f != null)
                {
                    w.WriteStartObject("fps");
                    w.WriteString("process", f.Name);
                    w.WriteNumber("pid", f.Pid);
                    w.WriteNumber("fps", f.Fps);
                    w.WriteNumber("low1", f.Low1);
                    w.WriteNumber("ms", f.FrameMs);
                    w.WriteEndObject();
                }
                w.WriteEndObject();
            }
            cached = ms.ToArray();
            lastUpdate = now;
        }
        return cached;
    }
}

var listener = new HttpListener();
listener.Prefixes.Add($"http://127.0.0.1:{Port}/");
try { listener.Start(); }
catch (Exception ex) { Log("could not listen on port " + Port + ": " + ex.Message); return; } // port taken

while (listener.IsListening)
{
    HttpListenerContext ctx;
    try { ctx = listener.GetContext(); } catch { break; }
    _ = Task.Run(() =>
    {
        try
        {
            var path = ctx.Request.Url?.AbsolutePath ?? "/";
            byte[] body;
            if (path == "/sensors")
            {
                if (ctx.Request.QueryString["fps"] == "1") fpsMon.Touch();
                body = Snapshot();
            }
            else if (path == "/ping")
                body = JsonSerializer.SerializeToUtf8Bytes(new { app = AppName, version = Version, admin = isAdmin, pawnio = PawnIoInstalled() });
            else { ctx.Response.StatusCode = 404; ctx.Response.Close(); return; }
            ctx.Response.ContentType = "application/json; charset=utf-8";
            ctx.Response.ContentLength64 = body.Length;
            ctx.Response.OutputStream.Write(body, 0, body.Length);
            ctx.Response.Close();
        }
        catch { try { ctx.Response.Abort(); } catch { } }
    });
}
