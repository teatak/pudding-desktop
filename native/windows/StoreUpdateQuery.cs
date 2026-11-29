using System;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Windows.ApplicationModel;
using Windows.Foundation;
using Windows.Services.Store;

// Runs inside the installed package. stdout is a versioned JSON-lines protocol;
// installation is armed first, and only starts after the parent sends "install".
class StoreUpdateQuery
{
    [ComImport, Guid("3E68D4BD-7135-4D10-8018-9FB6D9F33FA1"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IInitializeWithWindow { void Initialize(IntPtr hwnd); }
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    static readonly object outputLock = new object();
    static readonly ConcurrentQueue<string> commands = new ConcurrentQueue<string>();
    static volatile bool parentGone;
    static bool finished;

    static void Emit(object value)
    {
        lock (outputLock)
        {
            Console.WriteLine(new JavaScriptSerializer().Serialize(value));
            Console.Out.Flush();
        }
    }

    static void Progress(StorePackageUpdateStatus progress)
    {
        lock (outputLock)
        {
            if (!finished) Emit(new { protocol = 1, @event = "progress",
                percent = progress.TotalDownloadProgress * 100,
                packagePercent = progress.PackageDownloadProgress * 100,
                state = progress.PackageUpdateState.ToString() });
        }
    }

    static void Finish(object value)
    {
        lock (outputLock)
        {
            finished = true;
            Emit(value);
        }
    }

    static void Pump(Stopwatch elapsed, int timeout)
    {
        // Store owns deployment. When Windows closes the parent, release this
        // package without canceling the system's installation operation.
        if (parentGone) Environment.Exit(0);
        if (elapsed.ElapsedMilliseconds > timeout) throw new TimeoutException("Microsoft Store operation timed out");
        Application.DoEvents();
        Thread.Sleep(10);
    }

    [STAThread]
    static int Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        string command = args.Length == 0 ? "check" : args[0];
        try
        {
            bool silent = command == "download-silent";
            if (command != "check" && command != "download" && command != "install" && !silent) throw new ArgumentException("Unknown Store command");
            if (silent && args.Length != 1) throw new ArgumentException("Silent downloads do not take an owner window");
            using (var window = new Control())
            {
                var package = Package.Current;
                string family = package.Id.FamilyName;
                IntPtr owner = window.Handle;
                if (command == "download" || command == "install")
                {
                    if (args.Length != 3) throw new ArgumentException("An owner HWND and process ID are required");
                    owner = new IntPtr(long.Parse(args[1], System.Globalization.CultureInfo.InvariantCulture));
                    uint ownerPID;
                    GetWindowThreadProcessId(owner, out ownerPID);
                    if (!IsWindow(owner) || ownerPID != uint.Parse(args[2])) throw new ArgumentException("Invalid Pudding owner window");
                }
                if (command != "check")
                {
                    var reader = new Thread(() => {
                        string line;
                        while ((line = Console.ReadLine()) != null) commands.Enqueue(line);
                        parentGone = true;
                    });
                    reader.IsBackground = true;
                    reader.Start();
                }
                var context = StoreContext.GetDefault();
                ((IInitializeWithWindow)(object)context).Initialize(owner);
                var query = context.GetAppAndOptionalStorePackageUpdatesAsync();
                var elapsed = Stopwatch.StartNew();
                while (query.Status == AsyncStatus.Started)
                {
                    try { Pump(elapsed, 25000); }
                    catch { query.Cancel(); throw; }
                }
                var updates = query.GetResults().Where(update => update.Package.Id.FamilyName == family).ToArray();
                if (command == "check")
                {
                    var current = package.Id.Version;
                    Emit(new { available = updates.Length > 0, packageFamily = family,
                        installedVersion = string.Format("{0}.{1}.{2}.{3}", current.Major, current.Minor, current.Build, current.Revision) });
                    return 0;
                }
                if (updates.Length == 0)
                {
                    Finish(new { protocol = 1, @event = "result", state = "no-update" });
                    return 0;
                }
                var version = package.Id.Version;
                bool requiresConfirmation = command == "install" && !context.CanSilentlyDownloadStorePackageUpdates;
                Emit(new { protocol = 1, @event = "ready", packageFamily = family, requiresConfirmation,
                    installedVersion = string.Format("{0}.{1}.{2}.{3}", version.Major, version.Minor, version.Build, version.Revision) });
                // A background attempt must never show Store consent UI or
                // borrow/activate a Pudding window. Leave the offer actionable.
                if (silent && !context.CanSilentlyDownloadStorePackageUpdates)
                {
                    Finish(new { protocol = 1, @event = "result", state = "requires-user" });
                    return 0;
                }
                if (command == "install")
                {
                    elapsed.Restart();
                    string request;
                    while (!commands.TryDequeue(out request)) Pump(elapsed, 300000);
                    if (request != "install") throw new ArgumentException("Installation was not authorized");
                    if (!IsWindow(owner)) throw new InvalidOperationException("Pudding update window closed before installation");
                }
                IAsyncOperationWithProgress<StorePackageUpdateResult, StorePackageUpdateStatus> operation;
                if (command == "install") operation = requiresConfirmation
                    ? context.RequestDownloadAndInstallStorePackageUpdatesAsync(updates)
                    : context.TrySilentDownloadAndInstallStorePackageUpdatesAsync(updates);
                else if (silent || context.CanSilentlyDownloadStorePackageUpdates) operation = context.TrySilentDownloadStorePackageUpdatesAsync(updates);
                else operation = context.RequestDownloadStorePackageUpdatesAsync(updates);
                operation.Progress = (info, progress) => Progress(progress);
                elapsed.Restart();
                while (operation.Status == AsyncStatus.Started)
                {
                    string request;
                    if (commands.TryDequeue(out request) && request == "cancel") operation.Cancel();
                    try { Pump(elapsed, 7200000); }
                    catch { operation.Cancel(); throw; }
                }
                if (operation.Status == AsyncStatus.Canceled)
                {
                    Finish(new { protocol = 1, @event = "result", state = "canceled" });
                    return 0;
                }
                var result = operation.GetResults();
                if (result.OverallState != StorePackageUpdateState.Completed && result.OverallState != StorePackageUpdateState.Canceled)
                    throw new InvalidOperationException("Microsoft Store update failed: " + result.OverallState);
                Finish(new { protocol = 1, @event = "result", state = result.OverallState == StorePackageUpdateState.Completed ? "completed" : "canceled" });
                return 0;
            }
        }
        catch (Exception error)
        {
            if (command != "check") Finish(new { protocol = 1, @event = "error", message = error.Message, code = error.HResult });
            Console.Error.WriteLine("Microsoft Store " + command + " failed (0x" + error.HResult.ToString("X8") + "): " + error.Message);
            return 1;
        }
    }
}
