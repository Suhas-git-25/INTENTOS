import type { ChaosMode } from '../config.js';

export interface ChaosService {
  getMode(): ChaosMode;
  setMode(mode: ChaosMode): void;
  consumeRetryEffect(): 'none' | 'gateway_timeout' | 'verify_fail';
}

export function createChaosService(defaultMode: ChaosMode = 'none'): ChaosService {
  let mode: ChaosMode = defaultMode;
  let gatewayTimeoutRemaining = defaultMode === 'gateway_timeout' ? 2 : 0;
  let verifyFailPending = defaultMode === 'verify_fail';

  return {
    getMode(): ChaosMode {
      return mode;
    },
    setMode(nextMode: ChaosMode): void {
      mode = nextMode;
      gatewayTimeoutRemaining = nextMode === 'gateway_timeout' ? 2 : 0;
      verifyFailPending = nextMode === 'verify_fail';
    },
    consumeRetryEffect(): 'none' | 'gateway_timeout' | 'verify_fail' {
      if (mode === 'gateway_timeout' && gatewayTimeoutRemaining > 0) {
        gatewayTimeoutRemaining--;
        if (gatewayTimeoutRemaining === 0) {
          mode = 'none';
        }
        return 'gateway_timeout';
      }
      if (mode === 'verify_fail' && verifyFailPending) {
        verifyFailPending = false;
        mode = 'none';
        return 'verify_fail';
      }
      return 'none';
    },
  };
}
