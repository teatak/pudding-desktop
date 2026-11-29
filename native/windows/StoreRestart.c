#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <appmodel.h>
#include <stdint.h>

// Only the Electron browser process loads this module. RegisterApplicationRestart
// registers its CALLER, so running it in StoreUpdateQuery.exe would be incorrect.
// The module only needs the stable Node-API v1 initializer and create_int32 ABI:
// https://nodejs.org/api/n-api.html#napi_create_int32
// Resolve the one function from Electron to avoid a Node/Electron import library.
// Opaque pointers are the Node-API handle types; no V8 or Node internals are used.
typedef void *napi_env;
typedef void *napi_value;
typedef int (__cdecl *create_int32_fn)(napi_env, int, napi_value *);

__declspec(dllexport) int32_t node_api_module_get_api_version_v1(void) { return 1; }

__declspec(dllexport) napi_value napi_register_module_v1(napi_env env, napi_value exports)
{
    (void)exports;
    create_int32_fn create_int32 = (create_int32_fn)GetProcAddress(GetModuleHandleW(NULL), "napi_create_int32");
    if (!create_int32) return NULL;
    UINT32 length = 0;
    LONG identity = GetCurrentPackageFullName(&length, NULL);
    HRESULT result = identity == ERROR_INSUFFICIENT_BUFFER
        ? RegisterApplicationRestart(L"", RESTART_NO_CRASH | RESTART_NO_HANG | RESTART_NO_REBOOT)
        : HRESULT_FROM_WIN32(identity);
    napi_value value;
    if (create_int32(env, (int)result, &value) != 0) return NULL;
    return value;
}
