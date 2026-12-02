// Native glue for the Capacitor shell: hardware back button, app pause, haptics.
// In a plain browser these calls fall back to the web implementations or do nothing.
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';

const native = () => {
  try { return Capacitor.isNativePlatform(); } catch { return false; }
};

export function initNative(game) {
  if (!native()) return;
  document.documentElement.classList.add('native');
  App.addListener('backButton', () => game.onBack());
  App.addListener('pause', () => game.onAppPause());
}

let enabled = true;
export function setHaptics(on) { enabled = on; }

export function haptic(kind = 'light') {
  if (!enabled) return;
  try {
    if (native()) {
      if (kind === 'success') Haptics.notification({ type: NotificationType.Success });
      else if (kind === 'error') Haptics.notification({ type: NotificationType.Error });
      else Haptics.impact({ style: kind === 'heavy' ? ImpactStyle.Heavy : kind === 'medium' ? ImpactStyle.Medium : ImpactStyle.Light });
    } else if (navigator.vibrate && matchMedia('(pointer: coarse)').matches) {
      navigator.vibrate(kind === 'heavy' ? 40 : kind === 'medium' ? 20 : 8);
    }
  } catch { /* haptics are optional */ }
}
