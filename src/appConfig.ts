import packageJson from "../package.json";

interface FacebookGroupPublisherPackageConfig {
  version: string;
  facebookGroupPublisher?: {
    updateUrl?: string;
    updatePublicKey?: string;
  };
}

const packageConfig = packageJson as FacebookGroupPublisherPackageConfig;

export const APP_NAME = "facebook-group-publisher";
export const APP_VERSION = packageConfig.version;

// Update feed settings are baked from package.json at build time; env vars override for dev/testing.
export const UPDATE_MANIFEST_URL = (
  process.env.FB_UPDATE_URL ??
  packageConfig.facebookGroupPublisher?.updateUrl ??
  ""
).trim();
export const UPDATE_PUBLIC_KEY = (
  process.env.FB_UPDATE_PUBLIC_KEY ??
  packageConfig.facebookGroupPublisher?.updatePublicKey ??
  ""
).trim();
