// Test-only identity source. No keychain is created, opened, imported into or
// added to a search list. TLS signing still uses real Security.framework keys.
#import <Foundation/Foundation.h>
#import <Security/Security.h>
#include <dispatch/dispatch.h>
#include <stdlib.h>

static CFArrayRef identities;
static OSStatus importStatus = errSecNotAvailable;

static void LoadMemoryIdentities(void) {
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    @autoreleasepool {
      if (@available(macOS 15.0, *)) {
        const char *paths = getenv("PUDDING_MTLS_IDENTITIES");
        if (!paths) return;
        NSMutableArray *loaded = [NSMutableArray array];
        for (NSString *path in [[NSString stringWithUTF8String:paths] componentsSeparatedByString:@":"]) {
          NSData *data = [NSData dataWithContentsOfFile:path];
          if (!data) { importStatus = errSecDecode; return; }
          // Never remove this option or fall back to a persistent import.
          NSDictionary *options = @{(__bridge id)kSecImportExportPassphrase:@"pudding-test-only",
                                    (__bridge id)kSecImportToMemoryOnly:@YES};
          CFArrayRef items = NULL;
          importStatus = SecPKCS12Import((__bridge CFDataRef)data, (__bridge CFDictionaryRef)options, &items);
          if (importStatus != errSecSuccess) return;
          for (NSDictionary *item in (__bridge NSArray *)items) {
            id identity = item[(__bridge id)kSecImportItemIdentity];
            if (identity) [loaded addObject:identity];
          }
          CFRelease(items);
        }
        if (loaded.count != 2) { importStatus = errSecItemNotFound; return; }
        identities = CFBridgingRetain([loaded copy]);
        fprintf(stderr, "mtls fixture: loaded 2 identities into process memory only\n");
      }
    }
  });
}

static OSStatus FixtureItemCopyMatching(CFDictionaryRef query, CFTypeRef *result) {
  if (!CFEqual(CFDictionaryGetValue(query, kSecClass) ?: CFSTR(""), kSecClassIdentity)) {
    return SecItemCopyMatching(query, result);
  }
  LoadMemoryIdentities();
  if (importStatus != errSecSuccess || !identities) return importStatus;
  // Chromium requests all signing identities as references. Fail unsupported
  // queries instead of consulting the user's identity store.
  if (CFDictionaryGetValue(query, kSecReturnRef) != kCFBooleanTrue ||
      !CFEqual(CFDictionaryGetValue(query, kSecMatchLimit) ?: CFSTR(""), kSecMatchLimitAll)) return errSecParam;
  *result = CFRetain(identities);
  return errSecSuccess;
}

static SecIdentityRef FixtureIdentityCopyPreferred(CFStringRef name, CFArrayRef usage, CFArrayRef issuers) {
  // Existing preferred identities must not escape the fixture's isolated set.
  return NULL;
}

#define INTERPOSE(replacement, original) \
  __attribute__((used)) static struct {const void *replace; const void *original;} interpose_##original \
  __attribute__((section("__DATA,__interpose"))) = {(const void *)&replacement, (const void *)&original};
INTERPOSE(FixtureItemCopyMatching, SecItemCopyMatching)
INTERPOSE(FixtureIdentityCopyPreferred, SecIdentityCopyPreferred)
