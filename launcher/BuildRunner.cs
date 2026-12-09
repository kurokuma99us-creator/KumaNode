using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace KumaNodeLauncher
{
    internal sealed class BuildRunner
    {
        private readonly string _projectRoot;
        private NativeMethods.ProcessJob _activeJob;

        public BuildRunner(string projectRoot)
        {
            _projectRoot = projectRoot;
        }

        public string LastStderrLine { get; private set; }

        public async Task<int> RunStepAsync(string exePath, string args, IDictionary<string, string> dotEnv, CancellationToken ct)
        {
            LastStderrLine = null;
            NativeMethods.ProcessJob job = new NativeMethods.ProcessJob();
            _activeJob = job;

            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = Environment.GetEnvironmentVariable("ComSpec") ?? "cmd.exe";
            psi.Arguments = string.Format("/d /c \"\"{0}\" {1}\"", exePath, args);
            psi.WorkingDirectory = _projectRoot;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            psi.StandardOutputEncoding = Encoding.UTF8;
            psi.StandardErrorEncoding = Encoding.UTF8;
            ApplyEnvironment(psi, dotEnv);

            TaskCompletionSource<int> tcs = new TaskCompletionSource<int>();
            Process proc = new Process();
            proc.StartInfo = psi;
            proc.EnableRaisingEvents = true;
            proc.OutputDataReceived += delegate(object s, DataReceivedEventArgs e)
            {
                if (!string.IsNullOrEmpty(e.Data)) LauncherLog.Append("BUILD", e.Data);
            };
            proc.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e)
            {
                if (!string.IsNullOrEmpty(e.Data))
                {
                    LastStderrLine = e.Data;
                    LauncherLog.Append("BUILD", e.Data);
                }
            };
            proc.Exited += delegate
            {
                try
                {
                    tcs.TrySetResult(proc.ExitCode);
                }
                catch (Exception ex)
                {
                    LauncherLog.Debug("BuildRunner.ExitCode", ex);
                    tcs.TrySetResult(-1);
                }
            };

            try
            {
                proc.Start();
                job.AddProcess(proc);
                proc.BeginOutputReadLine();
                proc.BeginErrorReadLine();

                using (ct.Register(delegate
                {
                    TerminateQuietly(job, "BuildRunner.Cancel");
                    tcs.TrySetCanceled();
                }))
                {
                    return await tcs.Task.ConfigureAwait(false);
                }
            }
            finally
            {
                _activeJob = null;
                DisposeQuietly(proc, "BuildRunner.DisposeProcess");
                DisposeQuietly(job, "BuildRunner.DisposeJob");
            }
        }

        public void TerminateActive()
        {
            NativeMethods.ProcessJob job = _activeJob;
            if (job != null) TerminateQuietly(job, "BuildRunner.TerminateActive");
        }

        public static void ApplyEnvironment(ProcessStartInfo psi, IDictionary<string, string> dotEnv)
        {
            if (dotEnv == null) return;
            foreach (KeyValuePair<string, string> kv in dotEnv)
            {
                psi.EnvironmentVariables[kv.Key] = kv.Value;
            }
        }

        public static string FindExecutableOnPath(string fileName)
        {
            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
            string[] parts = pathEnv.Split(new char[] { ';' }, StringSplitOptions.RemoveEmptyEntries);
            foreach (string rawDir in parts)
            {
                string dir = rawDir.Trim().Trim('"');
                if (dir.Length == 0) continue;
                try
                {
                    string candidate = Path.Combine(dir, fileName);
                    if (File.Exists(candidate)) return candidate;
                }
                catch (Exception ex)
                {
                    LauncherLog.Debug("BuildRunner.FindExecutableOnPath", ex);
                }
            }
            return null;
        }

        public static async Task<string> RunQuickCommandAsync(string exePath, string args, IDictionary<string, string> dotEnv, CancellationToken ct)
        {
            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = exePath;
            psi.Arguments = args;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            ApplyEnvironment(psi, dotEnv);

            using (Process proc = Process.Start(psi))
            {
                if (proc == null) return "";
                string output = await proc.StandardOutput.ReadToEndAsync().ConfigureAwait(false);
                await WaitProcessExitAsync(proc, 5000).ConfigureAwait(false);
                return output ?? "";
            }
        }

        public static int ParseNodeMajor(string versionText)
        {
            if (string.IsNullOrEmpty(versionText)) return 0;
            string trimmed = versionText.Trim();
            if (trimmed.StartsWith("v", StringComparison.OrdinalIgnoreCase))
            {
                trimmed = trimmed.Substring(1);
            }
            int dot = trimmed.IndexOf('.');
            if (dot > 0) trimmed = trimmed.Substring(0, dot);
            int major;
            return int.TryParse(trimmed, out major) ? major : 0;
        }

        public static Task<bool> WaitProcessExitAsync(Process proc, int timeoutMs)
        {
            return Task.Run(delegate
            {
                try
                {
                    return proc.WaitForExit(timeoutMs);
                }
                catch (Exception ex)
                {
                    LauncherLog.Debug("BuildRunner.WaitProcessExit", ex);
                    return true;
                }
            });
        }

        public static void TerminateQuietly(NativeMethods.ProcessJob job, string scope)
        {
            try
            {
                job.TerminateAll();
            }
            catch (Exception ex)
            {
                LauncherLog.Debug(scope, ex);
            }
        }

        public static void DisposeQuietly(IDisposable resource, string scope)
        {
            if (resource == null) return;
            try
            {
                resource.Dispose();
            }
            catch (Exception ex)
            {
                LauncherLog.Debug(scope, ex);
            }
        }
    }
}
