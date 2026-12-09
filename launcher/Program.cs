using System;
using System.IO;
using System.IO.Compression;
using System.IO.Pipes;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace KumaNodeLauncher
{
    internal static class Program
    {
        private const string ResourcePrefix = "KumaNode.Embedded.";

        [STAThread]
        private static void Main(string[] args)
        {
            AppDomain.CurrentDomain.AssemblyResolve += OnAssemblyResolve;

            string projectRoot = LauncherConfig.ResolveProjectRoot();
            string scopeHash = LauncherConfig.ComputeScopeHash(projectRoot);
            string mutexName = "Local\\KumaNode.Launcher." + scopeHash;
            string pipeName = "KumaNode.Launcher.Pipe." + scopeHash;

            bool autostart = false;
            if (args != null)
            {
                foreach (string arg in args)
                {
                    if (string.Equals(arg, "--autostart", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(arg, "--minimized", StringComparison.OrdinalIgnoreCase))
                    {
                        autostart = true;
                    }
                }
            }

            bool createdNew;
            using (Mutex singleInstance = new Mutex(true, mutexName, out createdNew))
            {
                if (!createdNew)
                {
                    if (!autostart) SignalExistingInstance(pipeName);
                    return;
                }

                PreloadWebView2NativeLoader(projectRoot);
                RunGui(projectRoot, pipeName, autostart);
            }
        }

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static void RunGui(string projectRoot, string pipeName, bool autostart)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            string exePath = Assembly.GetExecutingAssembly().Location;
            using (TrayAppContext context = new TrayAppContext(projectRoot, exePath, pipeName, autostart))
            {
                Application.Run(context);
            }
        }

        private static Assembly OnAssemblyResolve(object sender, ResolveEventArgs args)
        {
            try
            {
                AssemblyName requested = new AssemblyName(args.Name);
                byte[] bytes = ReadDecompressedResource(ResourcePrefix + requested.Name + ".dll.gz");
                if (bytes != null) return Assembly.Load(bytes);
            }
            catch (Exception ex)
            {
                LauncherLog.Debug("Program.OnAssemblyResolve", ex);
            }
            return null;
        }

        private static void PreloadWebView2NativeLoader(string projectRoot)
        {
            try
            {
                byte[] dllBytes = ReadDecompressedResource(ResourcePrefix + "WebView2Loader.dll.gz");
                if (dllBytes == null || dllBytes.Length == 0) return;

                string nativeDir = Path.Combine(LauncherConfig.GetDataDirectory(projectRoot), "webview2", "native", "x64");
                Directory.CreateDirectory(nativeDir);
                string targetPath = Path.Combine(nativeDir, "WebView2Loader.dll");

                bool needWrite = !File.Exists(targetPath);
                if (!needWrite)
                {
                    try
                    {
                        byte[] existing = File.ReadAllBytes(targetPath);
                        needWrite = !BytesEqual(ComputeSha256(existing), ComputeSha256(dllBytes));
                    }
                    catch
                    {
                        needWrite = false;
                    }
                }

                if (needWrite)
                {
                    try
                    {
                        File.WriteAllBytes(targetPath, dllBytes);
                    }
                    catch
                    {
                        string hashName = BitConverter.ToString(ComputeSha256(dllBytes)).Replace("-", "").Substring(0, 12);
                        targetPath = Path.Combine(nativeDir, "WebView2Loader-" + hashName + ".dll");
                        if (!File.Exists(targetPath)) File.WriteAllBytes(targetPath, dllBytes);
                    }
                }

                NativeMethods.LoadLibrary(targetPath);
            }
            catch (Exception ex)
            {
                LauncherLog.Debug("Program.PreloadWebView2NativeLoader", ex);
            }
        }

        private static byte[] ReadDecompressedResource(string resourceName)
        {
            Assembly self = Assembly.GetExecutingAssembly();
            using (Stream stream = self.GetManifestResourceStream(resourceName))
            {
                if (stream == null) return null;
                using (GZipStream gz = new GZipStream(stream, CompressionMode.Decompress))
                using (MemoryStream ms = new MemoryStream())
                {
                    gz.CopyTo(ms);
                    return ms.ToArray();
                }
            }
        }

        private static byte[] ComputeSha256(byte[] data)
        {
            using (SHA256 sha = SHA256.Create()) return sha.ComputeHash(data);
        }

        private static bool BytesEqual(byte[] a, byte[] b)
        {
            if (a == null || b == null || a.Length != b.Length) return false;
            for (int i = 0; i < a.Length; i++) if (a[i] != b[i]) return false;
            return true;
        }

        private static void SignalExistingInstance(string pipeName)
        {
            try
            {
                using (NamedPipeClientStream client = new NamedPipeClientStream(".", pipeName, PipeDirection.Out))
                {
                    client.Connect(1500);
                    using (StreamWriter writer = new StreamWriter(client, new UTF8Encoding(false)))
                    {
                        writer.WriteLine("SHOW");
                        writer.Flush();
                    }
                }
            }
            catch (Exception ex)
            {
                LauncherLog.Debug("Program.SignalExistingInstance", ex);
            }
        }
    }
}
