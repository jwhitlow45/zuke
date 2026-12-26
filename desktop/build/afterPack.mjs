import { FuseV1Options, FuseVersion, flipFuses } from "@electron/fuses";
import { execFileSync } from "node:child_process";
import path from "node:path";

/**
 * Turns off the ways to run the app as something else, such as a Node with all
 * its rights, and makes it load only the code it was packed with. macOS then
 * wants the changed app signed again, which takes no certificate.
 */
export default async function afterPack({ appOutDir, electronPlatformName: system, packager }) {
  const name = packager.appInfo.productFilename, bundle = path.join(appOutDir, `${name}.app`);
  const program = system === "darwin" ? path.join(bundle, "Contents", "MacOS", name) : path.join(appOutDir, system === "win32" ? `${name}.exe` : packager.executableName);
  await flipFuses(program, {
    version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
    // Its key would be in the keychain, which macOS asks about after each update of an app without a certificate. The database is in the same folder as the cookies anyway.
    [FuseV1Options.EnableCookieEncryption]: false,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
  });
  if (system === "darwin") execFileSync("codesign", ["--force", "--deep", "--sign", "-", bundle], { stdio: "inherit" });
}
