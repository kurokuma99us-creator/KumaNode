using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;

namespace KumaNodeLauncher
{
    /// <summary>Per-user remote workbench settings persisted as JSON.</summary>
    internal sealed class RemoteState
    {
        public string ServerUrl { get; set; }
        public bool AutoUpdateKn { get; set; }
        public int? WindowX { get; set; }
        public int? WindowY { get; set; }
        public int? WindowWidth { get; set; }
        public int? WindowHeight { get; set; }
        public bool WindowMaximized { get; set; }

        public RemoteState()
        {
            AutoUpdateKn = true;
            WindowWidth = 1360;
            WindowHeight = 860;
        }
    }

    /// <summary>
    /// File locations. Everything lives under %LOCALAPPDATA%\KumaNode: the workbench's own data in "remote", and the
    /// kn CLI in "bin" (the same folder the server's install.ps1 uses, so both install paths agree).
    /// KUMANODE_REMOTE_ROOT overrides the base folder (for isolated testing).
    /// </summary>
    internal static class RemotePaths
    {
        public static string Root()
        {
            string custom = Environment.GetEnvironmentVariable("KUMANODE_REMOTE_ROOT");
            if (!string.IsNullOrWhiteSpace(custom)) return custom.Trim();
            string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            return Path.Combine(local, "KumaNode");
        }

        public static string DataDir() { return Path.Combine(Root(), "remote"); }
        public static string WebViewDir() { return Path.Combine(DataDir(), "webview2"); }
        public static string NativeDir() { return Path.Combine(WebViewDir(), "native", "x64"); }
        public static string LogsDir() { return Path.Combine(DataDir(), "logs"); }
        public static string StatePath() { return Path.Combine(DataDir(), "remote-state.json"); }
        public static string KnBinDir() { return Path.Combine(Root(), "bin"); }

        /// <summary>The kn CLI home (~/.kumanode, or KUMANODE_HOME), where `kn login` saves config.json.</summary>
        public static string KnHomeDir()
        {
            string custom = Environment.GetEnvironmentVariable("KUMANODE_HOME");
            if (!string.IsNullOrWhiteSpace(custom)) return custom.Trim();
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".kumanode");
        }
    }

    internal static class RemoteStateStore
    {
        public static RemoteState Load()
        {
            try
            {
                string path = RemotePaths.StatePath();
                if (!File.Exists(path)) return new RemoteState();
                RemoteState state = new JavaScriptSerializer().Deserialize<RemoteState>(File.ReadAllText(path, Encoding.UTF8));
                return state ?? new RemoteState();
            }
            catch (Exception ex)
            {
                LauncherLog.Debug("RemoteStateStore.Load", ex);
                return new RemoteState();
            }
        }

        public static void Save(RemoteState state)
        {
            try
            {
                Directory.CreateDirectory(RemotePaths.DataDir());
                File.WriteAllText(RemotePaths.StatePath(), new JavaScriptSerializer().Serialize(state), new UTF8Encoding(false));
            }
            catch (Exception ex)
            {
                LauncherLog.Debug("RemoteStateStore.Save", ex);
            }
        }
    }

    /// <summary>A parsed server address: its origin, plus a `#pair=` fragment when a pairing link was pasted.</summary>
    internal sealed class ServerAddress
    {
        public string Origin { get; private set; }
        public string PairFragment { get; private set; }

        /// <summary>
        /// Accepts "host:port", "http(s)://host:port[/...]" or a pairing link "http://host:port/#pair=CODE".
        /// </summary>
        public static bool TryParse(string input, out ServerAddress address, out string error)
        {
            address = null;
            error = null;
            string raw = (input ?? "").Trim();
            if (raw.Length == 0)
            {
                error = "請輸入伺服器位址或配對連結。";
                return false;
            }
            if (raw.IndexOf("://", StringComparison.Ordinal) < 0) raw = "http://" + raw;
            Uri uri;
            if (!Uri.TryCreate(raw, UriKind.Absolute, out uri) ||
                (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps) ||
                string.IsNullOrEmpty(uri.Host))
            {
                error = "位址格式不正確，例如：http://192.168.1.20:4886";
                return false;
            }
            ServerAddress result = new ServerAddress();
            result.Origin = uri.GetLeftPart(UriPartial.Authority).TrimEnd('/');
            string fragment = uri.Fragment ?? "";
            result.PairFragment = fragment.StartsWith("#pair=", StringComparison.Ordinal) ? fragment : "";
            address = result;
            return true;
        }
    }

    internal static class RemoteNative
    {
        private static readonly IntPtr HwndBroadcast = new IntPtr(0xffff);
        private const uint WmSettingChange = 0x001A;
        private const uint SmtoAbortIfHung = 0x0002;

        [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern IntPtr SendMessageTimeout(
            IntPtr hWnd, uint msg, UIntPtr wParam, string lParam, uint flags, uint timeout, out UIntPtr result);

        /// <summary>Tells Explorer and newly started terminals that user environment variables (PATH) changed.</summary>
        public static void BroadcastEnvironmentChange()
        {
            try
            {
                UIntPtr ignored;
                SendMessageTimeout(HwndBroadcast, WmSettingChange, UIntPtr.Zero, "Environment", SmtoAbortIfHung, 3000, out ignored);
            }
            catch (Exception ex)
            {
                LauncherLog.Debug("RemoteNative.BroadcastEnvironmentChange", ex);
            }
        }
    }
}
