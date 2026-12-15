import { wowdramaProvider } from './wowdrama.js';
import { doonungonlineProvider } from './doonungonline.js';

function isEnabled(envName, defaultValue = true) {
  const val = process.env[envName];
  if (val === undefined || val === '') return defaultValue;
  return val.toLowerCase() === 'true' || val === '1';
}

/**
 * Return the list of enabled providers based on environment flags.
 */
export function getEnabledProviders() {
  const providers = [];
  if (isEnabled('ENABLE_WOWDRAMA', true)) {
    providers.push(wowdramaProvider);
  }
  if (isEnabled('ENABLE_DOONUNGONLINE', true)) {
    providers.push(doonungonlineProvider);
  }
  return providers;
}
