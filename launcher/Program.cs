using System;
using System.IO;
using System.IO.Pipes;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace KumaNodeLauncher
{
    internal static class Program
    {
        [STAThread]
        private static void Main(string[] args)
        {
            EmbeddedAssets.InstallAssemblyResolver();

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

                EmbeddedAssets.PreloadWebView2NativeLoader(
                    Path.Combine(LauncherConfig.GetDataDirectory(projectRoot), "webview2", "native", "x64"));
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
