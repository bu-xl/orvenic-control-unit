import type { ComputerState, Light, LightPatch, LightState, Reason } from '@orvenic/protocol';

export type PortErrorCode = 'disconnected' | 'unsupported' | 'output_unavailable' | 'not_allowed' | 'timeout';

/** 기기 어댑터가 던지는 오류. 엔진은 code로 상태를, reason으로 화면 문구를 정한다. */
export class PortError extends Error {
  constructor(
    public code: PortErrorCode,
    public reason?: Reason,
  ) {
    super(reason ? `${code}:${reason}` : code);
  }
}

/**
 * 컴퓨터 제어 통로. 모바일은 LAN/릴레이 세션, 데스크톱은 OS 호출, 데모는 DemoWorld가 구현한다.
 * op는 멱등 키다. 같은 op가 다시 오면 구현체는 다시 실행하지 않고 처음 결과를 돌려줘야 한다.
 */
export interface ComputerPort {
  getState(computerId: string): Promise<ComputerState>;
  setOutput(computerId: string, outputId: string, op: string): Promise<void>;
  setVolume(computerId: string, volume: number, op: string): Promise<void>;
  setMute(computerId: string, muted: boolean, op: string): Promise<void>;
  setMicMute(computerId: string, muted: boolean, op: string): Promise<void>;
  /** verified=true 프로세스 확인됨, false 실행 요청만 받아들여짐 */
  launchApp(computerId: string, appId: string, op: string): Promise<{ verified: boolean }>;
}

export interface LightPort {
  getState(light: Light): Promise<LightState>;
  set(light: Light, patch: LightPatch, op: string): Promise<void>;
  recallScene(bridgeId: string, sceneId: string, op: string): Promise<void>;
}
