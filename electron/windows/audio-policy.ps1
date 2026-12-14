# PlanoraVoice - lists capture devices and sets the default microphone.
#   audio-policy.ps1 list                      -> [{"id","name","isDefault","isDefaultComm"}]
#   audio-policy.ps1 set <id> <all|console|comm> [<id2> <console|comm>] -> {"ok":true}
#   (the optional second pair restores both roles in one call at Windows shutdown)
# Uses the Windows Core Audio API (IMMDeviceEnumerator) and the undocumented
# but long-stable IPolicyConfig interface (Vista..11). Windows PowerShell 5.1,
# C# 5. Keep this file ASCII-only.
param(
  [Parameter(Mandatory = $true, Position = 0)][ValidateSet('list', 'set')][string]$Command,
  [Parameter(Position = 1)][string]$Id,
  [Parameter(Position = 2)][ValidateSet('all', 'console', 'comm')][string]$Role = 'all',
  [Parameter(Position = 3)][string]$Id2,
  [Parameter(Position = 4)][ValidateSet('all', 'console', 'comm')][string]$Role2 = 'comm'
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false

$source = @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace PlanoraVoice
{
    [StructLayout(LayoutKind.Sequential)]
    public struct PropertyKey
    {
        public Guid fmtid;
        public int pid;
    }

    // PROPVARIANT is 16 bytes on x86 and 24 on x64: pad to be safe on both.
    [StructLayout(LayoutKind.Explicit)]
    public struct PropVariant
    {
        [FieldOffset(0)] public ushort vt;
        [FieldOffset(8)] public IntPtr pointerValue;
        [FieldOffset(16)] public IntPtr padding;
    }

    [Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IPropertyStore
    {
        [PreserveSig] int GetCount(out int count);
        [PreserveSig] int GetAt(int index, out PropertyKey key);
        [PreserveSig] int GetValue(ref PropertyKey key, out PropVariant value);
        [PreserveSig] int SetValue(ref PropertyKey key, ref PropVariant value);
        [PreserveSig] int Commit();
    }

    [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDevice
    {
        [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
        [PreserveSig] int OpenPropertyStore(int access, out IPropertyStore store);
        [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
        [PreserveSig] int GetState(out int state);
    }

    [Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceCollection
    {
        [PreserveSig] int GetCount(out int count);
        [PreserveSig] int Item(int index, out IMMDevice device);
    }

    [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceEnumerator
    {
        [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IMMDeviceCollection devices);
        [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
        [PreserveSig] int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IMMDevice device);
        [PreserveSig] int RegisterEndpointNotificationCallback(IntPtr client);
        [PreserveSig] int UnregisterEndpointNotificationCallback(IntPtr client);
    }

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    class MMDeviceEnumeratorComObject
    {
    }

    // Only SetDefaultEndpoint is used; the other slots keep the vtable order.
    [Guid("f8679f50-850a-41cf-9c72-430f290290c8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IPolicyConfig
    {
        [PreserveSig] int GetMixFormat(IntPtr a, IntPtr b);
        [PreserveSig] int GetDeviceFormat(IntPtr a, int b, IntPtr c);
        [PreserveSig] int ResetDeviceFormat(IntPtr a);
        [PreserveSig] int SetDeviceFormat(IntPtr a, IntPtr b, IntPtr c);
        [PreserveSig] int GetProcessingPeriod(IntPtr a, int b, IntPtr c, IntPtr d);
        [PreserveSig] int SetProcessingPeriod(IntPtr a, IntPtr b);
        [PreserveSig] int GetShareMode(IntPtr a, IntPtr b);
        [PreserveSig] int SetShareMode(IntPtr a, IntPtr b);
        [PreserveSig] int GetPropertyValue(IntPtr a, int b, IntPtr c, IntPtr d);
        [PreserveSig] int SetPropertyValue(IntPtr a, int b, IntPtr c, IntPtr d);
        [PreserveSig] int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string id, int role);
        [PreserveSig] int SetEndpointVisibility(IntPtr a, int b);
    }

    [ComImport, Guid("870af99c-171d-4f9e-af0d-e63df40c2bc9")]
    class PolicyConfigClient
    {
    }

    public class CaptureDevice
    {
        public string Id;
        public string Name;
        public bool IsDefault;
        public bool IsDefaultComm;
    }

    public static class AudioPolicy
    {
        const int eCapture = 1;
        const int DEVICE_STATE_ACTIVE = 1;
        const int eConsole = 0;
        const int eMultimedia = 1;
        const int eCommunications = 2;
        const ushort VT_LPWSTR = 31;

        static IMMDeviceEnumerator Enumerator()
        {
            return (IMMDeviceEnumerator)(new MMDeviceEnumeratorComObject());
        }

        static string DefaultId(IMMDeviceEnumerator e, int role)
        {
            IMMDevice device;
            if (e.GetDefaultAudioEndpoint(eCapture, role, out device) != 0 || device == null) return null;
            string id;
            if (device.GetId(out id) != 0) return null;
            return id;
        }

        static string FriendlyName(IMMDevice device)
        {
            IPropertyStore store;
            if (device.OpenPropertyStore(0, out store) != 0 || store == null) return "";
            PropertyKey key = new PropertyKey();
            key.fmtid = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0");
            key.pid = 14;
            PropVariant value;
            if (store.GetValue(ref key, out value) != 0) return "";
            if (value.vt != VT_LPWSTR || value.pointerValue == IntPtr.Zero) return "";
            return Marshal.PtrToStringUni(value.pointerValue);
        }

        public static List<CaptureDevice> List()
        {
            IMMDeviceEnumerator e = Enumerator();
            string defaultConsole = DefaultId(e, eConsole);
            string defaultComm = DefaultId(e, eCommunications);
            IMMDeviceCollection collection;
            Marshal.ThrowExceptionForHR(e.EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE, out collection));
            int count;
            Marshal.ThrowExceptionForHR(collection.GetCount(out count));
            List<CaptureDevice> result = new List<CaptureDevice>();
            for (int i = 0; i < count; i++)
            {
                IMMDevice device;
                if (collection.Item(i, out device) != 0 || device == null) continue;
                string id;
                if (device.GetId(out id) != 0) continue;
                CaptureDevice c = new CaptureDevice();
                c.Id = id;
                c.Name = FriendlyName(device);
                c.IsDefault = id == defaultConsole;
                c.IsDefaultComm = id == defaultComm;
                result.Add(c);
            }
            return result;
        }

        public static void SetDefault(string id, string role)
        {
            IPolicyConfig policy = (IPolicyConfig)(new PolicyConfigClient());
            if (role == "all" || role == "console")
            {
                Marshal.ThrowExceptionForHR(policy.SetDefaultEndpoint(id, eConsole));
                Marshal.ThrowExceptionForHR(policy.SetDefaultEndpoint(id, eMultimedia));
            }
            if (role == "all" || role == "comm")
            {
                Marshal.ThrowExceptionForHR(policy.SetDefaultEndpoint(id, eCommunications));
            }
        }
    }
}
'@

# Compile errors must fail loudly (outside the try below).
if (-not ('PlanoraVoice.AudioPolicy' -as [type])) {
  Add-Type -TypeDefinition $source -Language CSharp
}

try {
  if ($Command -eq 'list') {
    $items = @(foreach ($d in [PlanoraVoice.AudioPolicy]::List()) {
        [pscustomobject]@{ id = $d.Id; name = $d.Name; isDefault = $d.IsDefault; isDefaultComm = $d.IsDefaultComm }
      })
    Write-Output (ConvertTo-Json -InputObject $items -Compress)
  }
  else {
    if (-not $Id) { throw 'missing device id' }
    [PlanoraVoice.AudioPolicy]::SetDefault($Id, $Role)
    if ($Id2) { [PlanoraVoice.AudioPolicy]::SetDefault($Id2, $Role2) }
    Write-Output '{"ok":true}'
  }
  exit 0
}
catch {
  Write-Output (ConvertTo-Json -InputObject @{ error = $_.Exception.Message } -Compress)
  exit 2
}
