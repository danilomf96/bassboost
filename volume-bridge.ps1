$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$source = @'
using System;
using System.Runtime.InteropServices;
namespace BassBoost {
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
  internal class MMDeviceEnumerator { }
  [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  internal interface IMMDeviceEnumerator {
    [PreserveSig] int EnumAudioEndpoints(int flow, uint state, out IntPtr devices);
    [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice device);
    [PreserveSig] int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IMMDevice device);
    [PreserveSig] int RegisterEndpointNotificationCallback(IntPtr callback);
    [PreserveSig] int UnregisterEndpointNotificationCallback(IntPtr callback);
  }
  [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  internal interface IMMDevice {
    [PreserveSig] int Activate(ref Guid id, uint context, IntPtr parameters, [MarshalAs(UnmanagedType.IUnknown)] out object result);
    [PreserveSig] int OpenPropertyStore(uint access, out IPropertyStore properties);
    [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
    [PreserveSig] int GetState(out uint state);
  }
  [ComImport, Guid("1CB9AD4C-DBFA-4C32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  internal interface IAudioClient {
    [PreserveSig] int Initialize(int mode, uint flags, long duration, long periodicity, IntPtr format, IntPtr session);
    [PreserveSig] int GetBufferSize(out uint frames);
    [PreserveSig] int GetStreamLatency(out long latency);
    [PreserveSig] int GetCurrentPadding(out uint frames);
    [PreserveSig] int IsFormatSupported(int mode, IntPtr format, out IntPtr closest);
    [PreserveSig] int GetMixFormat(out IntPtr format);
  }
  [StructLayout(LayoutKind.Sequential)]
  internal struct PropertyKey { public Guid fmtid; public uint pid; }
  [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  internal interface IPropertyStore {
    [PreserveSig] int GetCount(out uint count);
    [PreserveSig] int GetAt(uint index, out PropertyKey key);
    [PreserveSig] int GetValue(ref PropertyKey key, IntPtr value);
    [PreserveSig] int SetValue(ref PropertyKey key, IntPtr value);
    [PreserveSig] int Commit();
  }
  [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  internal interface IAudioSessionManager2 {
    [PreserveSig] int GetAudioSessionControl(IntPtr group, uint flags, out IntPtr control);
    [PreserveSig] int GetSimpleAudioVolume(IntPtr group, uint flags, out IntPtr volume);
    [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator sessions);
    [PreserveSig] int RegisterSessionNotification(IntPtr notification);
    [PreserveSig] int UnregisterSessionNotification(IntPtr notification);
    [PreserveSig] int RegisterDuckNotification(IntPtr id, IntPtr notification);
    [PreserveSig] int UnregisterDuckNotification(IntPtr notification);
  }
  [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  internal interface IAudioSessionEnumerator {
    [PreserveSig] int GetCount(out int count);
    [PreserveSig] int GetSession(int index, [MarshalAs(UnmanagedType.IUnknown)] out object session);
  }
  // IAudioSessionControl2 repeats the inherited IAudioSessionControl methods to keep the native vtable order.
  [ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  internal interface IAudioSessionControl2 {
    [PreserveSig] int GetState(out int state);
    [PreserveSig] int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string name);
    [PreserveSig] int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string name, ref Guid context);
    [PreserveSig] int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string path);
    [PreserveSig] int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string path, ref Guid context);
    [PreserveSig] int GetGroupingParam(out Guid group);
    [PreserveSig] int SetGroupingParam(ref Guid group, ref Guid context);
    [PreserveSig] int RegisterAudioSessionNotification(IntPtr notification);
    [PreserveSig] int UnregisterAudioSessionNotification(IntPtr notification);
    [PreserveSig] int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
    [PreserveSig] int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
    [PreserveSig] int GetProcessId(out uint pid);
    [PreserveSig] int IsSystemSoundsSession();
    [PreserveSig] int SetDuckingPreference([MarshalAs(UnmanagedType.Bool)] bool optOut);
  }
  [ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  internal interface ISimpleAudioVolume {
    [PreserveSig] int SetMasterVolume(float level, ref Guid context);
    [PreserveSig] int GetMasterVolume(out float level);
    [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid context);
    [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
  }
  [ComImport, Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  internal interface IAudioMeterInformation {
    [PreserveSig] int GetPeakValue(out float peak);
  }
  public sealed class SessionInfo {
    public int pid;
    public string name;
    public int state;
    public double peak;
    public bool muted;
    public bool system;
    public bool browser;
  }
  public sealed class AudioReport {
    public string deviceName;
    public int muted;
    public SessionInfo[] sessions;
  }
  public sealed class MixFormat {
    public int channels;
    public int sampleRate;
    public uint channelMask;
    public string deviceId;
  }
  // The declaration follows the native endpointvolume.h vtable, including unused methods.
  [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  internal interface IAudioEndpointVolume {
    [PreserveSig] int RegisterControlChangeNotify(IntPtr notify);
    [PreserveSig] int UnregisterControlChangeNotify(IntPtr notify);
    [PreserveSig] int GetChannelCount(out uint count);
    [PreserveSig] int SetMasterVolumeLevel(float level, ref Guid context);
    [PreserveSig] int SetMasterVolumeLevelScalar(float level, ref Guid context);
    [PreserveSig] int GetMasterVolumeLevel(out float level);
    [PreserveSig] int GetMasterVolumeLevelScalar(out float level);
    [PreserveSig] int SetChannelVolumeLevel(uint channel, float level, ref Guid context);
    [PreserveSig] int SetChannelVolumeLevelScalar(uint channel, float level, ref Guid context);
    [PreserveSig] int GetChannelVolumeLevel(uint channel, out float level);
    [PreserveSig] int GetChannelVolumeLevelScalar(uint channel, out float level);
    [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid context);
    [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
    [PreserveSig] int GetVolumeStepInfo(out uint step, out uint count);
    [PreserveSig] int VolumeStepUp(ref Guid context);
    [PreserveSig] int VolumeStepDown(ref Guid context);
    [PreserveSig] int QueryHardwareSupport(out uint mask);
    [PreserveSig] int GetVolumeRange(out float min, out float max, out float increment);
  }
  public sealed class VolumeState {
    public double volume;
    public bool muted;
    public string deviceId;
  }
  public static class SystemVolume {
    public static MixFormat Format() {
      IMMDeviceEnumerator enumerator = null; IMMDevice device = null; object activated = null;
      IntPtr format = IntPtr.Zero;
      try {
        enumerator = (IMMDeviceEnumerator)new MMDeviceEnumerator();
        Marshal.ThrowExceptionForHR(enumerator.GetDefaultAudioEndpoint(0, 1, out device));
        Guid iid = typeof(IAudioClient).GUID;
        Marshal.ThrowExceptionForHR(device.Activate(ref iid, 23, IntPtr.Zero, out activated));
        // GetMixFormat is valid before Initialize; this never opens a stream.
        Marshal.ThrowExceptionForHR(((IAudioClient)activated).GetMixFormat(out format));
        int channels = (ushort)Marshal.ReadInt16(format, 2);
        int rate = Marshal.ReadInt32(format, 4);
        bool extensible = (ushort)Marshal.ReadInt16(format, 0) == 0xfffe && (ushort)Marshal.ReadInt16(format, 16) >= 22;
        uint mask = extensible ? (uint)Marshal.ReadInt32(format, 20) : (channels == 2 ? 3u : channels == 1 ? 4u : 0u);
        string id; Marshal.ThrowExceptionForHR(device.GetId(out id));
        return new MixFormat { channels = channels, sampleRate = rate, channelMask = mask, deviceId = id };
      } finally {
        if (format != IntPtr.Zero) Marshal.FreeCoTaskMem(format);
        if (activated != null && Marshal.IsComObject(activated)) Marshal.FinalReleaseComObject(activated);
        if (device != null && Marshal.IsComObject(device)) Marshal.FinalReleaseComObject(device);
        if (enumerator != null && Marshal.IsComObject(enumerator)) Marshal.FinalReleaseComObject(enumerator);
      }
    }
    public static VolumeState ReadOrSet(bool set, double value) {
      if (set && (Double.IsNaN(value) || Double.IsInfinity(value) || value < 0 || value > 100))
        throw new ArgumentOutOfRangeException("value");
      IMMDeviceEnumerator enumerator = null;
      IMMDevice device = null;
      object activated = null;
      try {
        enumerator = (IMMDeviceEnumerator) new MMDeviceEnumerator();
        // eRender=0, eMultimedia=1; resolve each command to follow output-device changes.
        Marshal.ThrowExceptionForHR(enumerator.GetDefaultAudioEndpoint(0, 1, out device));
        Guid iid = typeof(IAudioEndpointVolume).GUID;
        Marshal.ThrowExceptionForHR(device.Activate(ref iid, 23, IntPtr.Zero, out activated));
        IAudioEndpointVolume endpoint = (IAudioEndpointVolume) activated;
        if (set) {
          Guid context = new Guid("278FE065-FA19-4C96-817C-9130297D30B1");
          Marshal.ThrowExceptionForHR(endpoint.SetMasterVolumeLevelScalar((float)(value / 100.0), ref context));
        }
        float level; bool mute; string id;
        Marshal.ThrowExceptionForHR(endpoint.GetMasterVolumeLevelScalar(out level));
        Marshal.ThrowExceptionForHR(endpoint.GetMute(out mute));
        Marshal.ThrowExceptionForHR(device.GetId(out id));
        return new VolumeState { volume = level * 100.0, muted = mute, deviceId = id };
      } finally {
        if (activated != null && Marshal.IsComObject(activated)) Marshal.FinalReleaseComObject(activated);
        if (device != null && Marshal.IsComObject(device)) Marshal.FinalReleaseComObject(device);
        if (enumerator != null && Marshal.IsComObject(enumerator)) Marshal.FinalReleaseComObject(enumerator);
      }
    }
  }
  public static class AudioSessions {
    static readonly string[] Browsers = { "chrome", "msedge", "firefox", "brave", "opera", "opera_gpu", "vivaldi", "iexplore", "chromium", "waterfox", "librewolf", "arc" };
    [DllImport("ole32.dll")] static extern int PropVariantClear(IntPtr value);
    static string DeviceName(IMMDevice device) {
      IPropertyStore store = null; IntPtr value = Marshal.AllocCoTaskMem(24);
      try {
        for (int i = 0; i < 24; i++) Marshal.WriteByte(value, i, 0);
        if (device.OpenPropertyStore(0, out store) != 0) return "";
        PropertyKey key = new PropertyKey { fmtid = new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0"), pid = 14 };
        if (store.GetValue(ref key, value) != 0) return "";
        if (Marshal.ReadInt16(value, 0) != 31) return "";
        IntPtr text = Marshal.ReadIntPtr(value, 8);
        return text == IntPtr.Zero ? "" : Marshal.PtrToStringUni(text);
      } finally {
        PropVariantClear(value); Marshal.FreeCoTaskMem(value);
        if (store != null && Marshal.IsComObject(store)) Marshal.FinalReleaseComObject(store);
      }
    }
    // Lists the audio sessions of the default output; with setMute the browsers' sessions are (un)muted.
    public static AudioReport Collect(bool setMute, bool mute) {
      IMMDeviceEnumerator enumerator = null; IMMDevice device = null; object activated = null; IAudioSessionEnumerator sessions = null;
      var list = new System.Collections.Generic.List<SessionInfo>();
      var report = new AudioReport();
      try {
        enumerator = (IMMDeviceEnumerator)new MMDeviceEnumerator();
        Marshal.ThrowExceptionForHR(enumerator.GetDefaultAudioEndpoint(0, 1, out device));
        report.deviceName = DeviceName(device);
        Guid iid = typeof(IAudioSessionManager2).GUID;
        Marshal.ThrowExceptionForHR(device.Activate(ref iid, 23, IntPtr.Zero, out activated));
        Marshal.ThrowExceptionForHR(((IAudioSessionManager2)activated).GetSessionEnumerator(out sessions));
        int count; Marshal.ThrowExceptionForHR(sessions.GetCount(out count));
        Guid context = new Guid("278FE065-FA19-4C96-817C-9130297D30B1");
        for (int i = 0; i < count; i++) {
          object session = null;
          try {
            if (sessions.GetSession(i, out session) != 0) continue;
            var control = (IAudioSessionControl2)session;
            var info = new SessionInfo();
            control.GetState(out info.state);
            uint pid; control.GetProcessId(out pid); info.pid = (int)pid;
            info.system = control.IsSystemSoundsSession() == 0;
            info.name = info.system ? "Sons do sistema" : "";
            if (!info.system && pid != 0) {
              try { info.name = System.Diagnostics.Process.GetProcessById((int)pid).ProcessName; } catch { }
            }
            if (String.IsNullOrEmpty(info.name)) { string display; if (control.GetDisplayName(out display) == 0) info.name = display; }
            if (String.IsNullOrEmpty(info.name)) info.name = "Aplicativo " + pid;
            info.browser = Array.IndexOf(Browsers, info.name.ToLowerInvariant()) >= 0;
            var meter = session as IAudioMeterInformation;
            float peak = 0; if (meter != null) meter.GetPeakValue(out peak);
            info.peak = Math.Round(peak, 3);
            var volume = session as ISimpleAudioVolume;
            if (volume != null) {
              if (setMute && info.browser) { if (volume.SetMute(mute, ref context) == 0) report.muted++; }
              bool muted; if (volume.GetMute(out muted) == 0) info.muted = muted;
            }
            list.Add(info);
          } finally { if (session != null && Marshal.IsComObject(session)) Marshal.FinalReleaseComObject(session); }
        }
        report.sessions = list.ToArray();
        return report;
      } finally {
        if (sessions != null && Marshal.IsComObject(sessions)) Marshal.FinalReleaseComObject(sessions);
        if (activated != null && Marshal.IsComObject(activated)) Marshal.FinalReleaseComObject(activated);
        if (device != null && Marshal.IsComObject(device)) Marshal.FinalReleaseComObject(device);
        if (enumerator != null && Marshal.IsComObject(enumerator)) Marshal.FinalReleaseComObject(enumerator);
      }
    }
  }
}
'@
try {
  Add-Type -TypeDefinition $source -Language CSharp
  [Console]::Out.WriteLine('{"ready":true}')
  [Console]::Out.Flush()
} catch {
  [Console]::Out.WriteLine((@{ready=$false; error=$_.Exception.Message} | ConvertTo-Json -Compress))
  exit 1
}
while ($null -ne ($line = [Console]::ReadLine())) {
  $requestId = $null
  try {
    $request = $line | ConvertFrom-Json
    $requestId = $request.id
    if ($request.command -eq 'quit') { break }
    if ($request.command -eq 'format') {
      $state = [BassBoost.SystemVolume]::Format()
      $reply = @{id=$requestId; ok=$true; channels=$state.channels; sampleRate=$state.sampleRate; channelMask=$state.channelMask; deviceId=$state.deviceId}
    } elseif ($request.command -eq 'audio' -or $request.command -eq 'muteBrowsers') {
      $report = [BassBoost.AudioSessions]::Collect(($request.command -eq 'muteBrowsers'), [bool]$request.value)
      $items = @($report.sessions | ForEach-Object { @{pid=$_.pid; name=$_.name; state=$_.state; peak=$_.peak; muted=$_.muted; system=$_.system; browser=$_.browser} })
      $reply = @{id=$requestId; ok=$true; audio=@{deviceName=$report.deviceName; muted=$report.muted; sessions=$items}}
    } else {
      if ($request.command -ne 'get' -and $request.command -ne 'set') { throw 'Comando de volume invalido.' }
      $state = [BassBoost.SystemVolume]::ReadOrSet(($request.command -eq 'set'), [double]$request.value)
      $reply = @{id=$requestId; ok=$true; volume=$state.volume; muted=$state.muted; deviceId=$state.deviceId}
    }
  } catch {
    $reply = @{id=$requestId; ok=$false; error=$_.Exception.Message}
  }
  [Console]::Out.WriteLine(($reply | ConvertTo-Json -Compress -Depth 6))
  [Console]::Out.Flush()
}
