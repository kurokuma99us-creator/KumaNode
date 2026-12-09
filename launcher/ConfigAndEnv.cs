using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

namespace KumaNodeLauncher
{
    internal enum TrayVisualState
    {
        Running,
        Starting,
        Error
    }

    internal sealed class LauncherState
    {
        public int? WindowX { get; set; }
        public int? WindowY { get; set; }
        public int? WindowWidth { get; set; }
        public int? WindowHeight { get; set; }
        public bool WindowMaximized { get; set; }
        public bool MinimizeHintShown { get; set; }

        public LauncherState()
        {
            WindowWidth = 1360;
            WindowHeight = 860;
        }
    }

    internal static class LauncherConfig
    {
        private const string AutoStartRunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
        private const string AutoStartValueName = "KumaNode";
        public const int DefaultPort = 4886;

        public static string ResolveProjectRoot()
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            if (string.IsNullOrEmpty(baseDir)) baseDir = Environment.CurrentDirectory;
            baseDir = Path.GetFullPath(baseDir).TrimEnd('\\', '/');

            string cursor = baseDir;
            for (int depth = 0; depth < 4; depth++)
            {
                if (File.Exists(Path.Combine(cursor, "package.json")) &&
                    File.Exists(Path.Combine(cursor, "server", "index.ts")))
                {
                    return cursor;
                }
                DirectoryInfo parent = Directory.GetParent(cursor);
                if (parent == null) break;
                cursor = parent.FullName;
            }
            return baseDir;
        }

        public static string ComputeScopeHash(string projectRoot)
        {
            using (SHA256 sha = SHA256.Create())
            {
                byte[] bytes = Encoding.UTF8.GetBytes(projectRoot.ToLowerInvariant());
                byte[] hash = sha.ComputeHash(bytes);
                StringBuilder sb = new StringBuilder(16);
                for (int i = 0; i < 8; i++) sb.Append(hash[i].ToString("x2"));
                return sb.ToString();
            }
        }

        public static string GetDataDirectory(string projectRoot)
        {
            string custom = Environment.GetEnvironmentVariable("KUMANODE_DATA");
            string dir = !string.IsNullOrWhiteSpace(custom)
                ? Path.GetFullPath(custom.Trim())
                : Path.Combine(projectRoot, "data");
            Directory.CreateDirectory(dir);
            return dir;
        }

        public static string GetStatePath(string projectRoot)
        {
            return Path.Combine(GetDataDirectory(projectRoot), "launcher-state.json");
        }

        public static LauncherState LoadState(string projectRoot)
        {
            string path = GetStatePath(projectRoot);
            if (!File.Exists(path)) return new LauncherState();
            try
            {
                string json = File.ReadAllText(path, Encoding.UTF8);
                JavaScriptSerializer serializer = new JavaScriptSerializer();
                LauncherState state = serializer.Deserialize<LauncherState>(json);
                return state ?? new LauncherState();
            }
            catch (Exception ex)
            {
                LauncherLog.Debug("LauncherConfig.LoadState", ex);
                return new LauncherState();
            }
        }

        public static void SaveState(string projectRoot, LauncherState state)
        {
            if (state == null) return;
            try
            {
                JavaScriptSerializer serializer = new JavaScriptSerializer();
                string json = serializer.Serialize(state);
                File.WriteAllText(GetStatePath(projectRoot), json, new UTF8Encoding(false));
            }
            catch (Exception ex)
            {
                LauncherLog.Debug("LauncherConfig.SaveState", ex);
            }
        }

        public static Dictionary<string, string> LoadDotEnv(string projectRoot)
        {
            Dictionary<string, string> values = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            string envPath = Path.Combine(projectRoot, ".env");
            if (!File.Exists(envPath)) return values;
            try
            {
                foreach (string rawLine in File.ReadAllLines(envPath, Encoding.UTF8))
                {
                    string line = rawLine.Trim();
                    if (line.Length > 0 && line[0] == '\uFEFF') line = line.Substring(1).Trim();
                    if (line.Length == 0 || line.StartsWith("#", StringComparison.Ordinal)) continue;
                    if (line.StartsWith("export ", StringComparison.Ordinal)) line = line.Substring(7).Trim();
                    int eq = line.IndexOf('=');
                    if (eq <= 0) continue;
                    string key = line.Substring(0, eq).Trim();
                    string value = line.Substring(eq + 1).Trim().Trim('"', '\'');
                    if (key.Length > 0) values[key] = value;
                }
            }
            catch (Exception ex)
            {
                LauncherLog.Debug("LauncherConfig.LoadDotEnv", ex);
            }
            return values;
        }

        public static void SavePortToDotEnv(string projectRoot, int port)
        {
            string envPath = Path.Combine(projectRoot, ".env");
            List<string> lines = new List<string>();
            bool replaced = false;
            if (File.Exists(envPath))
            {
                foreach (string line in File.ReadAllLines(envPath, Encoding.UTF8))
                {
                    string trimmed = line.Trim();
                    if (trimmed.StartsWith("KUMANODE_PORT=", StringComparison.OrdinalIgnoreCase))
                    {
                        lines.Add("KUMANODE_PORT=" + port);
                        replaced = true;
                    }
                    else
                    {
                        lines.Add(line);
                    }
                }
            }
            if (!replaced) lines.Add("KUMANODE_PORT=" + port);
            File.WriteAllText(envPath, string.Join("\n", lines.ToArray()) + "\n", new UTF8Encoding(false));
        }

        public static bool TryResolvePort(IDictionary<string, string> dotEnv, out int port, out string error)
        {
            port = DefaultPort;
            error = null;
            string raw = null;
            if (dotEnv != null && dotEnv.ContainsKey("KUMANODE_PORT")) raw = dotEnv["KUMANODE_PORT"];
            if (string.IsNullOrEmpty(raw)) raw = Environment.GetEnvironmentVariable("KUMANODE_PORT");
            if (string.IsNullOrEmpty(raw)) return true;

            int parsed;
            if (!int.TryParse(raw.Trim(), out parsed) || parsed < 1024 || parsed > 65535)
            {
                error = "KUMANODE_PORT 設定無效（必須為 1024 到 65535），目前值：" + raw;
                return false;
            }
            port = parsed;
            return true;
        }

        public static bool IsPortAvailable(int port)
        {
            try
            {
                IPEndPoint[] activeListeners = IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners();
                foreach (IPEndPoint ep in activeListeners)
                {
                    if (ep.Port == port) return false;
                }
            }
            catch (Exception ex)
            {
                LauncherLog.Debug("LauncherConfig.GetActiveTcpListeners", ex);
            }

            return CanBindExclusive(IPAddress.Any, port) && CanBindExclusive(IPAddress.Loopback, port);
        }

        private static bool CanBindExclusive(IPAddress address, int port)
        {
            TcpListener listener = null;
            try
            {
                listener = new TcpListener(address, port);
                listener.ExclusiveAddressUse = true;
                listener.Start();
                return true;
            }
            catch
            {
                return false;
            }
            finally
            {
                if (listener != null)
                {
                    try { listener.Stop(); } catch (Exception ex) { LauncherLog.Debug("LauncherConfig.CanBindExclusive", ex); }
                }
            }
        }

        public static string DetectWebView2Version()
        {
            string[] roots = new string[]
            {
                @"SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
                @"SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
            };
            RegistryKey[] hives = new RegistryKey[] { Registry.LocalMachine, Registry.CurrentUser };
            foreach (RegistryKey hive in hives)
            {
                foreach (string sub in roots)
                {
                    try
                    {
                        using (RegistryKey key = hive.OpenSubKey(sub))
                        {
                            if (key == null) continue;
                            string pv = key.GetValue("pv") as string;
                            if (!string.IsNullOrEmpty(pv) && pv != "0.0.0.0") return pv;
                        }
                    }
                    catch (Exception ex)
                    {
                        LauncherLog.Debug("LauncherConfig.DetectWebView2Version", ex);
                    }
                }
            }
            return null;
        }

        public static bool IsBoundsVisibleOnAnyScreen(Rectangle rect)
        {
            foreach (Screen screen in Screen.AllScreens)
            {
                Rectangle inter = Rectangle.Intersect(screen.WorkingArea, rect);
                if (inter.Width >= 120 && inter.Height >= 80) return true;
            }
            return false;
        }

        public static bool IsAutoStartEnabled(string exePath)
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(AutoStartRunKey, false))
                {
                    if (key == null) return false;
                    string val = key.GetValue(AutoStartValueName) as string;
                    return !string.IsNullOrEmpty(val) && val.IndexOf(exePath, StringComparison.OrdinalIgnoreCase) >= 0;
                }
            }
            catch (Exception ex)
            {
                LauncherLog.Debug("LauncherConfig.IsAutoStartEnabled", ex);
                return false;
            }
        }

        public static void SetAutoStart(string exePath, bool enabled)
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(AutoStartRunKey, true))
                {
                    if (key == null) return;
                    if (enabled)
                    {
                        key.SetValue(AutoStartValueName, "\"" + exePath + "\" --autostart");
                    }
                    else
                    {
                        key.DeleteValue(AutoStartValueName, false);
                    }
                }
            }
            catch (Exception ex)
            {
                LauncherLog.Warn("LauncherConfig.SetAutoStart", ex);
            }
        }
    }

    internal static class TrayIconFactory
    {
        public static Bitmap CreateLogoBitmap(int size)
        {
            Bitmap bmp = new Bitmap(size, size);
            using (Graphics g = Graphics.FromImage(bmp))
            {
                DrawKumaNodeEmblem(g, size, null);
            }
            return bmp;
        }

        public static Icon CreateStatusIcon(TrayVisualState state)
        {
            Color dotColor = state == TrayVisualState.Running
                ? Color.FromArgb(76, 201, 155)
                : (state == TrayVisualState.Error ? Color.FromArgb(239, 120, 136) : Color.FromArgb(234, 179, 84));
            using (Bitmap bmp = new Bitmap(32, 32))
            {
                using (Graphics g = Graphics.FromImage(bmp))
                {
                    DrawKumaNodeEmblem(g, 32, dotColor);
                }
                IntPtr hIcon = bmp.GetHicon();
                try
                {
                    using (Icon temp = Icon.FromHandle(hIcon))
                    {
                        return (Icon)temp.Clone();
                    }
                }
                finally
                {
                    NativeMethods.DestroyIcon(hIcon);
                }
            }
        }

        /// <summary>Creates a raw HICON with a red badge and white count; caller must DestroyIcon it.</summary>
        public static IntPtr CreateBadgeHicon(int count)
        {
            string text = count > 99 ? "9+" : count.ToString();
            const int size = 32;
            using (Bitmap bmp = new Bitmap(size, size, System.Drawing.Imaging.PixelFormat.Format32bppArgb))
            {
                using (Graphics g = Graphics.FromImage(bmp))
                {
                    g.SmoothingMode = SmoothingMode.AntiAlias;
                    g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
                    g.Clear(Color.Transparent);
                    using (SolidBrush red = new SolidBrush(Color.FromArgb(229, 57, 70)))
                    using (Pen rim = new Pen(Color.FromArgb(255, 255, 255), 2f))
                    {
                        g.FillEllipse(red, 1f, 1f, size - 2f, size - 2f);
                        g.DrawEllipse(rim, 1f, 1f, size - 2f, size - 2f);
                    }
                    float fontPx = text.Length == 1 ? 21f : 15f;
                    using (Font font = new Font("Segoe UI", fontPx, FontStyle.Bold, GraphicsUnit.Pixel))
                    using (SolidBrush white = new SolidBrush(Color.White))
                    using (StringFormat fmt = new StringFormat())
                    {
                        fmt.Alignment = StringAlignment.Center;
                        fmt.LineAlignment = StringAlignment.Center;
                        g.DrawString(text, font, white, new RectangleF(0f, 0.5f, size, size), fmt);
                    }
                }
                return bmp.GetHicon();
            }
        }

        private static void DrawKumaNodeEmblem(Graphics g, float size, Color? statusBadge)
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.Clear(Color.Transparent);
            float s = size / 64f;
            g.ScaleTransform(s, s);

            using (GraphicsPath bg = RoundedRect(2f, 2f, 60f, 60f, 14f))
            using (SolidBrush bgBrush = new SolidBrush(Color.FromArgb(36, 43, 56)))
            using (Pen borderPen = new Pen(Color.FromArgb(122, 162, 247), 2.4f))
            {
                g.FillPath(bgBrush, bg);
                g.DrawPath(borderPen, bg);
            }

            using (Pen edgePen = new Pen(Color.FromArgb(188, 198, 216), 3.0f))
            {
                edgePen.StartCap = LineCap.Round;
                edgePen.EndCap = LineCap.Round;
                g.DrawLine(edgePen, 20f, 20f, 44f, 20f);
                g.DrawLine(edgePen, 20f, 20f, 20f, 44f);
                g.DrawLine(edgePen, 20f, 20f, 44f, 44f);
            }

            using (SolidBrush blue = new SolidBrush(Color.FromArgb(122, 162, 247)))
            using (SolidBrush teal = new SolidBrush(Color.FromArgb(86, 204, 184)))
            using (SolidBrush amber = new SolidBrush(Color.FromArgb(234, 179, 84)))
            {
                g.FillEllipse(blue, 13f, 13f, 14f, 14f);
                g.FillEllipse(teal, 38f, 14f, 12f, 12f);
                g.FillEllipse(amber, 37f, 37f, 14f, 14f);
                g.FillEllipse(blue, 14f, 38f, 12f, 12f);
            }

            if (statusBadge.HasValue)
            {
                using (SolidBrush ring = new SolidBrush(Color.FromArgb(27, 32, 41)))
                using (SolidBrush dot = new SolidBrush(statusBadge.Value))
                {
                    g.FillEllipse(ring, 42f, 42f, 20f, 20f);
                    g.FillEllipse(dot, 45f, 45f, 14f, 14f);
                }
            }
        }

        private static GraphicsPath RoundedRect(float x, float y, float w, float h, float r)
        {
            float d = r * 2f;
            GraphicsPath path = new GraphicsPath();
            path.AddArc(x, y, d, d, 180, 90);
            path.AddArc(x + w - d, y, d, d, 270, 90);
            path.AddArc(x + w - d, y + h - d, d, d, 0, 90);
            path.AddArc(x, y + h - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }
    }
}
