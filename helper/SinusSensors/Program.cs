// SinusSensors: tiny hardware-sensor helper for the Sinus app.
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

const string AppName = "SinusSensors";
const string Version = "1.1.1";
const int Port = 8786;

using var mutex = new Mutex(true, "Global\\SinusSensorsHelper", out bool first);
if (!first) return; // already running

var fpsMon = new FpsMonitor();

var computer = new Computer
{
    IsCpuEnabled = true,
    IsGpuEnabled = true,
    IsMemoryEnabled = true,
    IsMotherboardEnabled = true,
    IsControllerEnabled = true,
    IsNetworkEnabled = true,
    IsStorageEnabled = true,
};
try { computer.Open(); } catch { /* keep going: some hardware groups may fail without driver/admin */ }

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

var gate = new object();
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
catch { return; } // port taken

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
