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
    [PreserveSig] int OpenPropertyStore(uint access, out IntPtr properties);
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
    } else {
      if ($request.command -ne 'get' -and $request.command -ne 'set') { throw 'Comando de volume invalido.' }
      $state = [BassBoost.SystemVolume]::ReadOrSet(($request.command -eq 'set'), [double]$request.value)
      $reply = @{id=$requestId; ok=$true; volume=$state.volume; muted=$state.muted; deviceId=$state.deviceId}
    }
  } catch {
    $reply = @{id=$requestId; ok=$false; error=$_.Exception.Message}
  }
  [Console]::Out.WriteLine(($reply | ConvertTo-Json -Compress))
  [Console]::Out.Flush()
}
