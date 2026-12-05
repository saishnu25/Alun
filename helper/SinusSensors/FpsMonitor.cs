// Frame-rate counter for the Sinus app. Counts "Present" events from DXGI / Direct3D 9 via Windows ETW
// (the same technique Intel PresentMon uses). Needs administrator rights, which this helper already has.
// The ETW session only runs while Sinus is showing an FPS widget (it stops itself after ~15 s without requests).

using System.Diagnostics;
using System.Runtime.InteropServices;
using Microsoft.Diagnostics.Tracing;
using Microsoft.Diagnostics.Tracing.Session;

sealed class FpsInfo
{
    public int Pid;
    public string Name = "";
    public double Fps, Low1, FrameMs;
}

sealed class FpsMonitor
{
    static readonly Guid Dxgi = new("CA11C036-0102-4A2D-A6AD-F03CFED5D3C9");   // Microsoft-Windows-DXGI
    static readonly Guid D3D9 = new("783ACA0A-790E-4D7F-8451-AA850511C6B9");   // Microsoft-Windows-D3D9

    // processes that present frames but are not games: the desktop compositor, shell, and Sinus itself
    static readonly HashSet<string> Ignored = new(StringComparer.OrdinalIgnoreCase)
        { "dwm", "explorer", "electron", "Sinus", "SinusSensors", "msedgewebview2", "ShellExperienceHost", "SearchHost", "StartMenuExperienceHost" };

    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);

    readonly object gate = new();
    readonly Dictionary<int, List<double>> frames = new(); // pid -> frame timestamps (ms)
    TraceEventSession? session;
    long lastAsk;
    Timer? idle;

    public bool Running => session != null;
    public string? Error { get; private set; }

    public void Touch()
    {
        Interlocked.Exchange(ref lastAsk, Environment.TickCount64);
        if (session != null) return;
        lock (gate)
        {
            if (session != null) return;
            Error = null;
            var t = new Thread(Run) { IsBackground = true, Name = "SinusFps" };
            t.Start();
            idle ??= new Timer(_ =>
            {
                if (Environment.TickCount64 - Interlocked.Read(ref lastAsk) > 15000) Stop();
            }, null, 5000, 5000);
        }
    }

    void Run()
    {
        try
        {
            using var s = new TraceEventSession("SinusSensorsFps");
            session = s;
            s.EnableProvider(Dxgi, TraceEventLevel.Informational, ulong.MaxValue);
            s.EnableProvider(D3D9, TraceEventLevel.Informational, ulong.MaxValue);
            s.Source.AllEvents += (TraceEvent e) =>
            {
                bool present = (e.ProviderGuid == Dxgi && (int)e.ID == 42) || (e.ProviderGuid == D3D9 && (int)e.ID == 1);
                if (!present) return;
                lock (gate)
                {
                    if (!frames.TryGetValue(e.ProcessID, out var list)) frames[e.ProcessID] = list = new List<double>(512);
                    list.Add(e.TimeStampRelativeMSec);
                    // keep roughly the last 5 seconds
                    double cut = e.TimeStampRelativeMSec - 5000;
                    int drop = 0;
                    while (drop < list.Count && list[drop] < cut) drop++;
                    if (drop > 0) list.RemoveRange(0, drop);
                }
            };
            s.Source.Process(); // blocks until the session is stopped
        }
        catch (Exception ex) { Error = ex.Message; }
        finally { session = null; lock (gate) frames.Clear(); }
    }

    public void Stop()
    {
        try { session?.Dispose(); } catch { }
        session = null;
    }

    static string NameOf(int pid)
    {
        try { return Process.GetProcessById(pid).ProcessName; } catch { return "pid " + pid; }
    }

    /// <summary>The game/app that is presenting frames: the foreground one if it is, otherwise the busiest.</summary>
    public FpsInfo? Get()
    {
        if (session == null) return null;
        int fg = 0;
        try { GetWindowThreadProcessId(GetForegroundWindow(), out uint p); fg = (int)p; } catch { }

        lock (gate)
        {
            double newest = 0;
            foreach (var l in frames.Values) if (l.Count > 0 && l[^1] > newest) newest = l[^1];
            if (newest <= 0) return null;

            int best = 0; double bestFps = 0;
            foreach (var (pid, list) in frames)
            {
                int n = 0;
                for (int i = list.Count - 1; i >= 0 && list[i] >= newest - 1000; i--) n++;
                if (n < 5) continue;
                if (pid == fg && !Ignored.Contains(NameOf(pid))) { best = pid; bestFps = n; break; }
                if (n > bestFps)
                {
                    string nm = NameOf(pid);
                    if (Ignored.Contains(nm)) continue;
                    best = pid; bestFps = n;
                }
            }
            if (best == 0) return null;

            var ts = frames[best];
            int cnt = 0;
            for (int i = ts.Count - 1; i >= 0 && ts[i] >= newest - 1000; i--) cnt++;

            // 1% low over the last ~5 s: the frame rate of the slowest 1 % of frames
            var dt = new List<double>(ts.Count);
            for (int i = 1; i < ts.Count; i++) dt.Add(ts[i] - ts[i - 1]);
            double low = 0, avgMs = 0;
            if (dt.Count >= 20)
            {
                dt.Sort();
                low = 1000.0 / dt[Math.Min(dt.Count - 1, (int)(dt.Count * 0.99))];
                avgMs = dt.Average();
            }
            return new FpsInfo { Pid = best, Name = NameOf(best), Fps = cnt, Low1 = Math.Round(low), FrameMs = Math.Round(avgMs, 1) };
        }
    }
}
