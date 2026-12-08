/* ==========================================================================
   ORVENIC Control Unit — Multi-Platform Interactive Prototype Engine
   Supports: iOS (HIG), Android (Material 3), Windows 11 (Fluent 2), macOS 14+
   ========================================================================== */

(function () {
  'use strict';

  /* --- 1. Uniform 1.5px Stroke Icon Registry --- */
  const ICONS = {
    home: '<path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5.5v-6.5h-5V21H4a1 1 0 0 1-1-1v-9.5Z"/>',
    monitor: '<rect x="2.5" y="4" width="19" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
    laptop: '<path d="M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10H4V6Z"/><path d="M2 19h20"/>',
    bulb: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.85c.65.48 1 1.25 1 2.05V16h5v-.1c0-.8.35-1.57 1-2.05A6 6 0 0 0 12 3Z"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>',
    briefcase: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 12h18"/>',
    gamepad: '<rect x="2.5" y="6.5" width="19" height="11" rx="5"/><path d="M7.5 10v4M5.5 12h4M15.5 11h.01M17.5 13h.01"/>',
    film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M17 9h4M3 15h4M17 15h4"/>',
    moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a7.5 7.5 0 1 0 10.5 10.5Z"/>',
    power: '<path d="M12 3v8M6.34 6.34a8 8 0 1 0 11.32 0"/>',
    volume: '<path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12"/>',
    volumeMute: '<path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="m16 9 5 6M21 9l-5 6"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6"/>',
    micMute: '<path d="M9 9v2a3 3 0 0 0 5.12 2.12M15 9.34V6a3 3 0 0 0-5.94-.6M5 11a7 7 0 0 0 11.4 5.4M12 18v3M9 21h6M3 3l18 18"/>',
    headset: '<path d="M4 13a8 8 0 0 1 16 0"/><rect x="3" y="13" width="4" height="6" rx="1.5"/><rect x="17" y="13" width="4" height="6" rx="1.5"/>',
    speaker: '<rect x="5" y="3" width="14" height="18" rx="2"/><circle cx="12" cy="14" r="3.5"/><circle cx="12" cy="7.5" r="1"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM18 18h3v3h-3zM14 19h2M19 14h2"/>',
    bluetooth: '<path d="m6.5 6.5 11 11L12 22V2l5.5 4.5-11 11"/>',
    bridge: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3"/>',
    phone: '<rect x="6" y="2.5" width="12" height="19" rx="2.5"/><path d="M10.5 18.5h3"/>',
    refresh: '<path d="M20 11a8 8 0 1 0-2 5.3L20 14"/><path d="M20 5v6h-6"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/>',
    rotate: '<rect x="4" y="7" width="10" height="14" rx="2"/><path d="M16 4h4v4M20 4l-4 4"/>',
    sliders: '<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="17" r="2"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    warn: '<path d="M12 3 2.5 20h19L12 3Z"/><path d="M12 9v5M12 17.5h.01"/>',
    close: '<path d="m6 6 12 12M18 6 6 18"/>',
    play: '<polygon points="7 4 19 12 7 20 7 4"/>',
    chevron: '<path d="m9 6 6 6-6 6"/>',
    app: '<rect x="3" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5"/>',
    sync: '<path d="M4 12a8 8 0 0 1 13.5-5.7L20 9M20 12a8 8 0 0 1-13.5 5.7L4 15"/><path d="M20 4v5h-5M4 20v-5h5"/>'
  };

  function icon(name, size = 16, cls = '') {
    const body = ICONS[name] || ICONS.app;
    return `<span class="ico ${cls}" style="width:${size}px;height:${size}px"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${body}</svg></span>`;
  }

  /* Deterministic 9x9 QR visual matrix */
  const QR_BITS = [
    1,1,1,0,1,0,1,1,1,
    1,0,1,0,0,1,1,0,1,
    1,1,1,0,1,1,1,1,1,
    0,0,0,1,0,1,0,0,0,
    1,0,1,1,1,0,1,1,0,
    0,1,0,0,1,1,0,0,1,
    1,1,1,0,1,0,1,0,1,
    1,0,1,1,0,1,0,1,0,
    1,1,1,0,1,1,1,0,1
  ];

  function renderQR() {
    return `<div class="qr-box" aria-label="페어링 QR 코드">${QR_BITS.map(b => `<span class="qr-px ${b ? 'on' : ''}"></span>`).join('')}</div>`;
  }

  /* --- 2. Shared Reactive Product State (PRD-faithful) --- */
  const state = {
    // Showcase controls
    iosOrientation: 'portrait',      // 'portrait' | 'landscape'
    androidOrientation: 'portrait',  // 'portrait' | 'landscape'
    phoneRelayOnline: true,          // Desktop -> Phone -> BLE relay availability
    simulatePartialFailure: true,    // When true, '게임' preset has 1 disconnected BLE lamp
    planTier: 'free',                // 'free' | 'pro-lifetime' | 'cloud-sub'

    // Per-platform active tabs
    iosTab: 'home',       // home | pc | lights | settings
    androidTab: 'home',   // home | pc | lights | settings
    winTab: 'dashboard',  // dashboard | audio | lights | pair
    macTab: 'dashboard',  // dashboard | audio | lights | pair

    // Mobile modals ('none' | 'editor' | 'qr' | 'undo-confirm')
    iosModal: 'none',
    androidModal: 'none',
    editingPresetId: 'game',
    testStepStatus: {},

    // Active selected PC on mobile
    activePcId: 'win',

    // Computers
    pcs: {
      win: {
        id: 'win',
        name: 'Windows 데스크톱',
        os: 'Windows 11 · Core Audio',
        status: 'online',
        statusText: '연결됨',
        lastChecked: '방금 확인',
        volume: 42,
        outputMuted: false,
        micMuted: false,
        volumeChangedExternally: true,
        activeOutput: 'headset',
        outputs: [
          { id: 'headset', name: 'SteelSeries Arctis 헤드셋', kind: 'headset', available: true },
          { id: 'speaker', name: '책상 USB 스피커', kind: 'speaker', available: true },
          { id: 'hdmi', name: 'LG 울트라기어 HDMI', kind: 'monitor', available: false }
        ],
        apps: ['Steam', 'Discord', 'VLC 플레이어'],
        syncStatus: '최신 (방금 동기화됨)'
      },
      mac: {
        id: 'mac',
        name: 'MacBook M2 Pro',
        os: 'macOS 14 · Core Audio',
        status: 'online',
        statusText: '연결됨',
        lastChecked: '방금 확인',
        volume: 28,
        outputMuted: false,
        micMuted: true,
        volumeChangedExternally: false,
        activeOutput: 'mac-spk',
        outputs: [
          { id: 'mac-spk', name: 'MacBook Pro 스피커', kind: 'speaker', available: true },
          { id: 'studio', name: 'Studio Display 오디오', kind: 'monitor', available: true },
          { id: 'airpods', name: 'AirPods Max', kind: 'headset', available: false }
        ],
        apps: ['Arc 브라우저', 'Slack', 'IINA'],
        syncStatus: '최신 (2분 전 동기화)'
      }
    },

    // Lights (mixing direct BLE via phone & direct Hue Bridge)
    lights: [
      {
        id: 'desk-bar',
        name: '책상 조명',
        model: 'Hue Play Bar',
        group: '책상',
        transport: 'BLE',
        host: '신우의 iPhone',
        connected: true,
        on: true,
        brightness: 70,
        supportsColor: true,
        color: '#FFB86C'
      },
      {
        id: 'monitor-back',
        name: '모니터 뒤 조명',
        model: 'Hue White Lamp',
        group: '책상',
        transport: 'BLE',
        host: '신우의 iPhone',
        connected: false, // reflects partial failure demo initially
        on: false,
        brightness: 30,
        supportsColor: false,
        color: '#FFB86C'
      },
      {
        id: 'room-bridge',
        name: '방 천장 그룹',
        model: 'Hue Bridge · 장면 지원',
        group: '방 전체',
        transport: 'Bridge',
        host: '로컬 네트워크 직접',
        connected: true,
        on: true,
        brightness: 60,
        supportsColor: true,
        color: '#E8F1FF',
        scene: '영화'
      }
    ],

    // Presets
    presets: [
      {
        id: 'work',
        name: '업무',
        icon: 'briefcase',
        targetPc: 'mac',
        summary: 'Mac · Arc·Slack · 스피커 25% · 흰색 80%',
        status: 'idle',
        statusNote: '준비됨'
      },
      {
        id: 'game',
        name: '게임',
        icon: 'gamepad',
        targetPc: 'win',
        summary: 'Win · 헤드셋 → Steam · 책상 30%',
        status: 'partial',
        statusNote: '게임 시작 · 조명 1개 연결 안 됨'
      },
      {
        id: 'movie',
        name: '영화',
        icon: 'film',
        targetPc: 'win',
        summary: 'Win · VLC · 스피커 35% · Hue 영화',
        status: 'idle',
        statusNote: 'Bridge 장면 포함'
      },
      {
        id: 'night',
        name: '야간',
        icon: 'moon',
        targetPc: 'win',
        summary: '볼륨 10% · 마이크 음소거 · 조명 10%',
        status: 'idle',
        statusNote: '저소음 모드'
      },
      {
        id: 'lights-off',
        name: '조명 끄기',
        icon: 'power',
        targetPc: null,
        summary: '컴퓨터 동작 없음 · 전체 조명 끄기',
        status: 'idle',
        statusNote: 'BLE + Bridge 3개'
      }
    ],

    // Last Execution Result (PRD Section 7)
    lastExecution: {
      runId: 'RUN-042',
      presetId: 'game',
      presetName: '게임',
      overall: 'partial', // 'running' | 'done' | 'partial'
      overallLabel: '일부 완료 · 3/4',
      timestamp: '방금 실행',
      canUndo: true,
      steps: [
        { id: 's1', label: 'Windows 기본 출력 → 헤드셋', state: 'ok', stateText: '완료', retriable: false },
        { id: 's2', label: 'Windows Steam 열기 (출력 확인 후)', state: 'ok', stateText: '완료', retriable: false },
        { id: 's3', label: '책상 조명 밝기 30% (BLE)', state: 'ok', stateText: '전송됨 · 확인 불가', retriable: false },
        { id: 's4', label: '모니터 뒤 조명 30% (BLE)', state: 'err', stateText: '연결 안 됨', retriable: true }
      ]
    },

    toastMessage: ''
  };

  /* --- 3. Interactive Actions --- */
  function runPreset(presetId, source = 'mobile') {
    const preset = state.presets.find(p => p.id === presetId);
    if (!preset) return;

    // Reset statuses
    state.presets.forEach(p => {
      if (p.id !== presetId && p.status === 'done') p.status = 'idle';
    });

    const isDesktopBleBlocked = (source === 'windows' || source === 'macos') && !state.phoneRelayOnline;

    if (presetId === 'game') {
      state.pcs.win.activeOutput = 'headset';
      state.lights[0].on = true;
      state.lights[0].brightness = 30;
      const failLamp = state.simulatePartialFailure || isDesktopBleBlocked;
      state.lights[1].connected = !failLamp;
      if (!failLamp) {
        state.lights[1].on = true;
        state.lights[1].brightness = 30;
      }

      preset.status = failLamp ? 'partial' : 'done';
      preset.statusNote = isDesktopBleBlocked
        ? '폰 앱 미연결 · BLE 조명 건너뜀'
        : failLamp
        ? '게임 시작 · 조명 1개 연결 안 됨'
        : '모든 동작 완료';

      state.lastExecution = {
        runId: 'RUN-' + Math.floor(100 + Math.random() * 899),
        presetId: 'game',
        presetName: '게임',
        overall: failLamp ? 'partial' : 'done',
        overallLabel: failLamp ? '일부 완료 · 3/4' : '완료 · 4/4',
        timestamp: '방금 실행',
        canUndo: true,
        steps: [
          { id: 's1', label: 'Windows 기본 출력 → 헤드셋', state: 'ok', stateText: '완료', retriable: false },
          { id: 's2', label: 'Windows Steam 열기 (출력 확인 후)', state: 'ok', stateText: '완료', retriable: false },
          {
            id: 's3',
            label: '책상 조명 밝기 30% (BLE)',
            state: isDesktopBleBlocked ? 'err' : 'warn',
            stateText: isDesktopBleBlocked ? '연결 안 됨' : '전송됨 · 확인 불가',
            retriable: isDesktopBleBlocked
          },
          {
            id: 's4',
            label: '모니터 뒤 조명 30% (BLE)',
            state: failLamp ? 'err' : 'ok',
            stateText: failLamp ? '연결 안 됨' : '완료',
            retriable: failLamp
          }
        ]
      };
    } else if (presetId === 'work') {
      state.pcs.mac.activeOutput = 'mac-spk';
      state.pcs.mac.volume = 25;
      state.lights[0].on = true;
      state.lights[0].brightness = 80;
      state.lights[0].color = '#E8F1FF';
      preset.status = isDesktopBleBlocked ? 'partial' : 'done';
      preset.statusNote = isDesktopBleBlocked ? 'Mac 완료 · 폰 BLE 확인 필요' : '업무 환경 적용됨';
      state.lastExecution = {
        runId: 'RUN-' + Math.floor(100 + Math.random() * 899),
        presetId: 'work',
        presetName: '업무',
        overall: isDesktopBleBlocked ? 'partial' : 'done',
        overallLabel: isDesktopBleBlocked ? '일부 완료 · 2/3' : '완료 · 3/3',
        timestamp: '방금 실행',
        canUndo: true,
        steps: [
          { id: 'w1', label: 'Mac 스피커 볼륨 25% 전환', state: 'ok', stateText: '완료', retriable: false },
          { id: 'w2', label: 'Mac Arc · Slack 실행', state: 'ok', stateText: '완료', retriable: false },
          {
            id: 'w3',
            label: '책상 조명 흰색 80% (BLE)',
            state: isDesktopBleBlocked ? 'err' : 'ok',
            stateText: isDesktopBleBlocked ? '폰 앱 필요' : '완료',
            retriable: isDesktopBleBlocked
          }
        ]
      };
    } else if (presetId === 'movie') {
      state.pcs.win.activeOutput = 'speaker';
      state.pcs.win.volume = 35;
      state.lights[2].on = true;
      state.lights[2].brightness = 25;
      state.lights[2].color = '#F97316';
      preset.status = 'done';
      preset.statusNote = 'Bridge 영화 장면 실행됨';
      state.lastExecution = {
        runId: 'RUN-' + Math.floor(100 + Math.random() * 899),
        presetId: 'movie',
        presetName: '영화',
        overall: 'done',
        overallLabel: '완료 · 3/3',
        timestamp: '방금 실행',
        canUndo: true,
        steps: [
          { id: 'm1', label: 'Windows 스피커 · 볼륨 35%', state: 'ok', stateText: '완료', retriable: false },
          { id: 'm2', label: 'Windows VLC 플레이어 열기', state: 'ok', stateText: '완료', retriable: false },
          { id: 'm3', label: 'Hue Bridge "영화" 장면 (직접)', state: 'ok', stateText: '완료', retriable: false }
        ]
      };
    } else if (presetId === 'night') {
      const pc = state.pcs[state.activePcId];
      pc.volume = 10;
      pc.micMuted = true;
      state.lights.forEach(l => {
        if (l.connected) {
          l.on = true;
          l.brightness = 10;
        }
      });
      preset.status = 'done';
      preset.statusNote = '야간 저소음 적용됨';
      state.lastExecution = {
        runId: 'RUN-' + Math.floor(100 + Math.random() * 899),
        presetId: 'night',
        presetName: '야간',
        overall: 'done',
        overallLabel: '완료 · 3/3',
        timestamp: '방금 실행',
        canUndo: true,
        steps: [
          { id: 'n1', label: `${pc.name} 볼륨 10%`, state: 'ok', stateText: '완료', retriable: false },
          { id: 'n2', label: `${pc.name} 마이크 음소거`, state: 'ok', stateText: '완료', retriable: false },
          { id: 'n3', label: '연결된 조명 그룹 밝기 10%', state: 'ok', stateText: '완료', retriable: false }
        ]
      };
    } else if (presetId === 'lights-off') {
      state.lights.forEach(l => {
        if (l.transport === 'Bridge' || !isDesktopBleBlocked) {
          l.on = false;
        }
      });
      preset.status = isDesktopBleBlocked ? 'partial' : 'done';
      preset.statusNote = isDesktopBleBlocked ? 'Bridge 끄기 완료 · BLE 미연결' : '조명 그룹 꺼짐';
      state.lastExecution = {
        runId: 'RUN-' + Math.floor(100 + Math.random() * 899),
        presetId: 'lights-off',
        presetName: '조명 끄기',
        overall: isDesktopBleBlocked ? 'partial' : 'done',
        overallLabel: isDesktopBleBlocked ? '일부 완료 · 1/2' : '완료 · 2/2',
        timestamp: '방금 실행',
        canUndo: true,
        steps: [
          { id: 'l1', label: 'Hue Bridge 방 천장 그룹 끄기', state: 'ok', stateText: '완료', retriable: false },
          {
            id: 'l2',
            label: 'BLE 책상 조명 그룹 끄기',
            state: isDesktopBleBlocked ? 'err' : 'ok',
            stateText: isDesktopBleBlocked ? '폰 앱 필요' : '완료',
            retriable: isDesktopBleBlocked
          }
        ]
      };
    }

    renderAll();
  }

  function retryFailedOnly() {
    if (!state.lastExecution) return;
    let retried = 0;
    state.lastExecution.steps = state.lastExecution.steps.map(s => {
      if (s.retriable) {
        retried++;
        return { ...s, state: 'ok', stateText: '재시도 완료', retriable: false };
      }
      return s;
    });
    if (retried > 0) {
      state.lights[1].connected = true;
      state.lights[1].on = true;
      state.lights[1].brightness = 30;
      state.lastExecution.overall = 'done';
      state.lastExecution.overallLabel = `완료 · 실패 ${retried}건만 재실행됨`;
      const preset = state.presets.find(p => p.id === state.lastExecution.presetId);
      if (preset) {
        preset.status = 'done';
        preset.statusNote = '실패 동작 재시도 완료';
      }
    }
    renderAll();
  }

  function executeUndoConfirmed() {
    state.pcs.win.volume = 35;
    state.pcs.win.activeOutput = 'speaker';
    state.pcs.win.volumeChangedExternally = false;
    state.lights[0].brightness = 70;
    state.lights[0].on = true;
    state.lastExecution.overall = 'done';
    state.lastExecution.overallLabel = '이전 설정으로 되돌림 (앱 닫기 제외)';
    state.lastExecution.canUndo = false;
    state.iosModal = 'none';
    state.androidModal = 'none';
    renderAll();
  }

  function getGroupLightSummary() {
    const connected = state.lights.filter(l => l.connected);
    const onCount = connected.filter(l => l.on).length;
    if (connected.length === 0) return { label: '상태 미확인', tone: 'muted' };
    if (onCount === state.lights.length) return { label: '모두 켜짐', tone: 'ok' };
    if (onCount > 0) return { label: `일부 켜짐 (${onCount}/${state.lights.length})`, tone: 'warn' };
    return { label: '모두 꺼짐', tone: 'muted' };
  }

  /* --- 4. Shared Mobile Sub-Screen Builders (iOS & Android Native Variants) --- */
  function renderMobileExecutionCard(platform) {
    const ex = state.lastExecution;
    if (!ex) return '';
    const hasFailed = ex.steps.some(s => s.retriable);
    const toneClass = ex.overall === 'done' ? 'ok' : 'warn';
    const cardCls = platform === 'ios' ? 'ios-card' : 'm3-card';

    return `
      <div class="${cardCls}" style="border-color:${ex.overall === 'partial' ? 'rgba(245,158,11,0.34)' : ''}">
        <div class="exec-result-head">
          <div style="display:flex;align-items:center;gap:6px;min-width:0">
            <span class="status-dot ${toneClass}"></span>
            <strong style="font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${ex.presetName} 실행 결과</strong>
          </div>
          <span class="status-inline ${toneClass}">${ex.overallLabel}</span>
        </div>
        ${ex.steps
          .map(
            s => `
          <div class="exec-step-row">
            <span style="color:${s.state === 'err' ? '#FCA5A5' : 'inherit'};opacity:${s.state === 'err' ? 1 : 0.88}">${s.label}</span>
            <span class="status-inline ${s.state === 'ok' ? 'ok' : s.state === 'warn' ? 'warn' : 'err'}">${s.stateText}</span>
          </div>`
          )
          .join('')}
        <div class="exec-actions-row">
          ${
            hasFailed
              ? `<button class="mini-action-btn accent" data-action="retry-failed">${icon('refresh', 13)} 실패 동작만 재시도</button>`
              : ''
          }
          ${
            ex.canUndo
              ? `<button class="mini-action-btn" data-action="open-undo" data-platform="${platform}">${icon('undo', 13)} 되돌리기</button>`
              : ''
          }
        </div>
      </div>
    `;
  }

  function renderMobileTabContent(platform, tab, isLandscape) {
    const isIOS = platform === 'ios';
    const pc = state.pcs[state.activePcId];
    const cardCls = isIOS ? 'ios-card' : 'm3-card';
    const lightSummary = getGroupLightSummary();

    if (tab === 'home') {
      return `
        ${
          !isLandscape
            ? isIOS
              ? `
          <div class="ios-pc-bar">
            ${Object.values(state.pcs)
              .map(
                p => `
              <button class="ios-pc-pill ${p.id === state.activePcId ? 'active' : ''}" data-action="select-pc" data-pc="${p.id}">
                <div style="text-align:left;min-width:0">
                  <div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${p.id === 'win' ? 'Windows' : 'MacBook'}</div>
                  <span class="ios-pc-pill-sub">${p.outputs.find(o => o.id === p.activeOutput)?.name.split(' ')[0]} · ${p.volume}%</span>
                </div>
                <span class="status-dot ok"></span>
              </button>`
              )
              .join('')}
          </div>`
              : `
          <div class="m3-segmented">
            ${Object.values(state.pcs)
              .map(
                p => `
              <button class="m3-seg-btn ${p.id === state.activePcId ? 'active' : ''}" data-action="select-pc" data-pc="${p.id}">
                <span class="status-dot ok"></span>
                <span>${p.id === 'win' ? 'Windows' : 'MacBook'}</span>
              </button>`
              )
              .join('')}
          </div>`
            : ''
        }

        <div class="${isIOS ? 'ios-header-row' : 'm3-topbar'}">
          <div>
            <h3 class="${isIOS ? 'ios-title' : ''}">프리셋</h3>
            <div style="font-size:11px;opacity:0.58;margin-top:2px">탭하여 실행 · 길게 눌러 편집</div>
          </div>
          ${
            isIOS
              ? `<button class="ios-add-btn" title="프리셋 추가" data-action="open-editor" data-platform="ios" data-preset="game">${icon('plus', 17)}</button>`
              : `<button class="ctrl-chip" style="border-radius:99px" data-action="open-qr" data-platform="android">${icon('qr', 13)} QR 추가</button>`
          }
        </div>

        <div class="${isIOS ? 'ios-preset-grid' : 'm3-preset-grid'}">
          ${state.presets
            .map((p, idx) => {
              const padCls = isIOS ? 'ios-preset-pad' : 'm3-preset-card';
              const stateCls = p.status === 'partial' ? 'partial' : p.status === 'done' ? 'done' : '';
              const badgeTone = p.status === 'partial' ? 'warn' : p.status === 'done' ? 'ok' : 'muted';
              const isSpan = idx === state.presets.length - 1 && state.presets.length % 2 === 1 && !isLandscape;
              if (isSpan) {
                return `
                <button class="${padCls} ${stateCls} full-span" data-action="run-preset" data-preset="${p.id}" data-source="${platform}">
                  <div style="display:flex;align-items:center;gap:11px;min-width:0">
                    <div class="${isIOS ? 'pad-icon-box' : 'm3-icon-tonal'}">${icon(p.icon, 18)}</div>
                    <div style="min-width:0">
                      <div class="pad-title" style="margin-top:0">${p.name}</div>
                      <div class="pad-meta" style="margin-top:2px">${p.summary}</div>
                    </div>
                  </div>
                  <span class="meta-tag">${p.statusNote}</span>
                </button>`;
              }
              return `
              <button class="${padCls} ${stateCls}" data-action="run-preset" data-preset="${p.id}" data-source="${platform}">
                <div class="pad-top">
                  <div class="${isIOS ? 'pad-icon-box' : 'm3-icon-tonal'}">${icon(p.icon, 18)}</div>
                  <span class="meta-tag mono">${p.targetPc ? (p.targetPc === 'win' ? 'Windows' : 'Mac') : '조명'}</span>
                </div>
                <div>
                  <div class="pad-title">${p.name}</div>
                  <div class="pad-meta">${p.summary}</div>
                  <div class="pad-status-line" style="color:${p.status === 'partial' ? '#FBBF24' : p.status === 'done' ? '#4ADE80' : 'rgba(255,255,255,0.48)'}">
                    <span class="status-dot ${p.status === 'partial' ? 'warn' : p.status === 'done' ? 'ok' : 'muted'}"></span>
                    <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${p.statusNote}</span>
                  </div>
                </div>
              </button>`;
            })
            .join('')}
        </div>

        <div class="ios-quick-row">
          <button class="ios-quick-btn ${pc.outputMuted ? 'muted-on' : ''}" data-action="toggle-out-mute" data-pc="${pc.id}">
            ${icon(pc.outputMuted ? 'volumeMute' : 'volume', 17)}
            <div style="min-width:0">
              <div style="font-size:12px;font-weight:650">${pc.outputMuted ? '출력 음소거됨' : `출력 ${pc.volume}%`}</div>
              <div style="font-size:10px;opacity:0.6">${pc.id === 'win' ? 'Windows' : 'MacBook'} OS 볼륨</div>
            </div>
          </button>
          <button class="ios-quick-btn ${pc.micMuted ? 'muted-on' : ''}" data-action="toggle-mic-mute" data-pc="${pc.id}">
            ${icon(pc.micMuted ? 'micMute' : 'mic', 17)}
            <div style="min-width:0">
              <div style="font-size:12px;font-weight:650">${pc.micMuted ? '마이크 꺼짐' : '마이크 켜짐'}</div>
              <div style="font-size:10px;opacity:0.6">OS 입력 끝점 기준</div>
            </div>
          </button>
        </div>

        <div class="${cardCls}">
          <div class="ios-card-head">
            <div style="display:flex;align-items:center;gap:7px">
              ${icon('bulb', 15)}
              <strong style="font-size:12.5px">조명 그룹</strong>
            </div>
            <span class="status-inline ${lightSummary.tone}">${lightSummary.label}</span>
          </div>
          <div style="display:flex;align-items:center;gap:10px">
            <input type="range" min="0" max="100" value="${state.lights[0].brightness}" class="tactile-slider ${isIOS ? '' : 'm3-slider'}" data-action="slide-light" data-light="desk-bar" />
            <span style="font-family:var(--font-mono);font-size:11.5px;width:36px;text-align:right">${state.lights[0].brightness}%</span>
          </div>
        </div>

        ${renderMobileExecutionCard(platform)}
      `;
    }

    if (tab === 'pc') {
      return `
        <div class="${isIOS ? 'ios-header-row' : 'm3-topbar'}">
          <h3 class="${isIOS ? 'ios-title' : ''}">컴퓨터</h3>
          <button class="ctrl-chip" data-action="open-qr" data-platform="${platform}">${icon('qr', 13)} QR 연결</button>
        </div>
        ${Object.values(state.pcs)
          .map(
            p => `
          <div class="${cardCls}" style="border-color:${p.id === state.activePcId ? 'var(--brand-accent-border)' : ''}">
            <div class="ios-card-head">
              <div style="display:flex;align-items:center;gap:8px">
                ${icon(p.id === 'win' ? 'monitor' : 'laptop', 17)}
                <div>
                  <div style="font-size:13.5px;font-weight:650">${p.name}</div>
                  <div style="font-size:10.5px;opacity:0.58">${p.os} · ${p.lastChecked}</div>
                </div>
              </div>
              <span class="status-inline ok">${p.statusText}</span>
            </div>

            <div style="font-size:11px;opacity:0.6;margin:6px 0 6px">시스템 기본 출력 장치</div>
            <div style="display:flex;flex-direction:column;gap:5px;margin-bottom:10px">
              ${p.outputs
                .map(
                  o => `
                <button
                  style="width:100%;padding:8px 10px;border-radius:11px;display:flex;align-items:center;justify-content:space-between;background:${
                    p.activeOutput === o.id ? 'var(--brand-accent-soft)' : 'rgba(255,255,255,0.04)'
                  };border:1px solid ${
                    p.activeOutput === o.id ? 'var(--brand-accent-border)' : 'rgba(255,255,255,0.06)'
                  };opacity:${o.available ? 1 : 0.55}"
                  data-action="switch-output" data-pc="${p.id}" data-output="${o.id}"
                >
                  <span style="display:flex;align-items:center;gap:7px;font-size:12px;font-weight:500">
                    ${icon(o.kind, 14)} ${o.name}
                  </span>
                  <span class="status-inline ${p.activeOutput === o.id ? 'ok' : o.available ? 'muted' : 'err'}">
                    ${p.activeOutput === o.id ? '사용 중' : o.available ? '선택 가능' : '미연결'}
                  </span>
                </button>`
                )
                .join('')}
            </div>

            <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px">
              ${icon('volume', 14)}
              <input type="range" min="0" max="100" value="${p.volume}" class="tactile-slider ${isIOS ? '' : 'm3-slider'}" data-action="slide-vol" data-pc="${p.id}" />
              <span style="font-family:var(--font-mono);font-size:11.5px;width:36px;text-align:right">${p.volume}%</span>
            </div>

            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">
              ${p.apps.map(a => `<span class="app-token">${a}</span>`).join('')}
            </div>
          </div>`
          )
          .join('')}
      `;
    }

    if (tab === 'lights') {
      return `
        <div class="${isIOS ? 'ios-header-row' : 'm3-topbar'}">
          <h3 class="${isIOS ? 'ios-title' : ''}">조명</h3>
          <span class="status-inline ${lightSummary.tone}">${lightSummary.label}</span>
        </div>

        <div class="${cardCls}" style="display:flex;align-items:center;justify-content:space-between;gap:10px">
          <div style="display:flex;align-items:center;gap:8px">
            ${icon('phone', 16)}
            <div>
              <div style="font-size:12px;font-weight:600">BLE 제어 담당 폰</div>
              <div style="font-size:10.5px;opacity:0.62">신우의 iPhone · 로컬 중계 ${state.phoneRelayOnline ? '활성' : '비활성'}</div>
            </div>
          </div>
          <span class="status-inline ${state.phoneRelayOnline ? 'ok' : 'err'}">${state.phoneRelayOnline ? '담당 중' : '앱 닫힘'}</span>
        </div>

        ${state.lights
          .map(
            l => `
          <div class="${cardCls}">
            <div class="ios-card-head">
              <div>
                <div style="display:flex;align-items:center;gap:6px">
                  <strong style="font-size:13.5px">${l.name}</strong>
                  <span class="meta-tag ${l.transport === 'Bridge' ? 'info' : 'accent'}">
                    ${l.transport === 'Bridge' ? '· Hue Bridge' : '· BLE'}
                  </span>
                </div>
                <div style="font-size:10.5px;opacity:0.58;margin-top:2px">${l.model} · ${l.connected ? '연결됨' : '연결 안 됨'}</div>
              </div>
              <button class="os-switch ${isIOS ? '' : 'm3-switch'} ${l.on && l.connected ? 'on' : ''}" data-action="toggle-light" data-light="${l.id}" aria-label="${l.name} 전원"></button>
            </div>

            ${
              l.connected
                ? `
              <div style="display:flex;align-items:center;gap:10px;margin-top:6px">
                <input type="range" min="0" max="100" value="${l.brightness}" class="tactile-slider ${isIOS ? '' : 'm3-slider'}" data-action="slide-light" data-light="${l.id}" />
                <span style="font-family:var(--font-mono);font-size:11.5px;width:36px;text-align:right">${l.brightness}%</span>
              </div>
              ${
                l.supportsColor
                  ? `<div class="swatch-row">
                      ${['#FFB86C', '#E8F1FF', '#F97316', '#7DD3FC']
                        .map(
                          c => `<button class="swatch-dot ${l.color === c ? 'active' : ''}" style="background:${c}" data-action="pick-color" data-light="${l.id}" data-color="${c}"></button>`
                        )
                        .join('')}
                      ${l.scene ? `<span class="meta-tag info" style="margin-left:auto">장면 · ${l.scene}</span>` : ''}
                    </div>`
                  : `<div style="margin-top:8px"><span class="meta-tag">색상 미지원 · 밝기만 지원</span></div>`
              }`
                : `<div style="display:flex;align-items:center;justify-content:space-between;margin-top:6px">
                    <span style="font-size:11px;color:#FCA5A5">조명 전원 또는 Bluetooth 범위를 확인하세요</span>
                    <button class="mini-action-btn" style="flex:0;padding:5px 10px" data-action="reconnect-light" data-light="${l.id}">재연결</button>
                  </div>`
            }
          </div>`
          )
          .join('')}
      `;
    }

    // Settings tab
    const planLabel =
      state.planTier === 'cloud-sub'
        ? 'Cloud Sync+ 구독 중'
        : state.planTier === 'pro-lifetime'
        ? 'Pro 평생 이용권 (로컬)'
        : '무료 플랜 (프리셋 5/6)';
    return `
      <div class="${isIOS ? 'ios-header-row' : 'm3-topbar'}">
        <h3 class="${isIOS ? 'ios-title' : ''}">설정</h3>
        <button class="native-link-btn" data-action="open-paywall" data-platform="${platform}">${planLabel}</button>
      </div>

      <div class="${cardCls}" style="border-color:rgba(255,190,66,0.34)">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px">
          <div>
            <div style="font-size:13px;font-weight:700">ORVENIC Pro · 플랜 관리</div>
            <div style="font-size:11px;opacity:0.74;margin-top:2px">1회 구매(₩12,900)로 서버 없이 평생 무제한 · 선택형 Cloud+ 구독</div>
          </div>
          <button class="mini-action-btn accent" style="flex:0;padding:6px 11px;white-space:nowrap" data-action="open-paywall" data-platform="${platform}">요금제</button>
        </div>
        <div style="font-size:10.5px;opacity:0.65">로컬 제어·BLE·Hue Bridge는 서버 없이 100% 오프라인 동작</div>
      </div>

      <div class="${cardCls}">
        <div style="font-size:12px;font-weight:650;margin-bottom:8px">기기 추가 및 연결 관리</div>
        <div style="display:flex;flex-direction:column;gap:7px">
          <button class="mini-action-btn" style="justify-content:space-between;padding:9px 11px" data-action="open-qr" data-platform="${platform}">
            <span style="display:flex;align-items:center;gap:7px">${icon('qr', 14)} 컴퓨터 추가 (QR 스캔)</span>
            ${icon('chevron', 13)}
          </button>
          <button class="mini-action-btn" style="justify-content:space-between;padding:9px 11px" data-action="open-editor" data-platform="${platform}" data-preset="game">
            <span style="display:flex;align-items:center;gap:7px">${icon('sliders', 14)} 프리셋 편집기 열기</span>
            ${icon('chevron', 13)}
          </button>
        </div>
      </div>

      <div class="${cardCls}">
        <div style="font-size:12px;font-weight:650;margin-bottom:8px">권한 및 로컬 보안 (Zero-Server)</div>
        <div class="exec-step-row"><span>로컬 네트워크 (mDNS · LAN)</span><span class="status-inline ok">허용됨</span></div>
        <div class="exec-step-row"><span>Bluetooth (BLE 직접 제어)</span><span class="status-inline ok">허용됨</span></div>
        <div class="exec-step-row"><span>데이터 저장소</span><span class="meta-tag info">로컬 전용 · ${state.planTier === 'cloud-sub' ? '클라우드 동기화 ON' : '서버 미사용'}</span></div>
        <div class="exec-step-row"><span>페어링 키 보관</span><span class="meta-tag mono">${isIOS ? 'iOS Keychain' : 'Android Keystore'}</span></div>
      </div>

      ${
        state.planTier === 'free'
          ? `<div class="ad-slot-glass">
              <div>
                <div style="font-size:9.5px;font-family:var(--font-mono);opacity:0.6">AD · 설정 하단 비침해 배너 (실행 화면 광고 0)</div>
                <div style="font-size:11.5px;font-weight:600;margin-top:2px">광고 없이 무제한 프리셋 쓰기</div>
              </div>
              <button class="mini-action-btn accent" style="flex:0;padding:5px 10px" data-action="open-paywall" data-platform="${platform}">Pro</button>
            </div>`
          : ''
      }
    `;
  }

  function renderMobileModal(platform) {
    const modal = platform === 'ios' ? state.iosModal : state.androidModal;
    if (modal === 'none') return '';

    if (modal === 'paywall') {
      return `
        <div class="mobile-sheet-backdrop" data-action="close-modal" data-platform="${platform}">
          <div class="mobile-sheet" onclick="event.stopPropagation()">
            <div class="sheet-handle"></div>
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px">
              <div>
                <strong style="font-size:15.5px">ORVENIC Pro 업그레이드</strong>
                <div style="font-size:10.5px;opacity:0.68">핵심 로컬 제어는 서버 없이 영구 동작합니다</div>
              </div>
              <button data-action="close-modal" data-platform="${platform}">${icon('close', 16)}</button>
            </div>

            <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:12px">
              <button style="text-align:left;padding:11px 12px;border-radius:16px;background:${
                state.planTier === 'pro-lifetime' ? 'rgba(245,158,11,0.24)' : 'rgba(255,255,255,0.08)'
              };border:1px solid ${
                state.planTier === 'pro-lifetime' ? 'rgba(255,190,66,0.6)' : 'rgba(255,255,255,0.18)'
              }" data-action="select-plan" data-plan="pro-lifetime" data-platform="${platform}">
                <div style="display:flex;align-items:center;justify-content:space-between">
                  <strong style="font-size:13px">Pro 평생 구매 · 1회 결제</strong>
                  <span style="font-family:var(--font-mono);font-size:13px;font-weight:700;color:#FFBE42">₩12,900</span>
                </div>
                <div style="font-size:11px;opacity:0.78;margin-top:4px;line-height:1.4">광고 완전 제거 · 무제한 프리셋/페이지 · Windows+Mac 다중 PC 제어 · 서버 없는 온디바이스 라이선스 검증</div>
              </button>

              <button style="text-align:left;padding:11px 12px;border-radius:16px;background:${
                state.planTier === 'cloud-sub' ? 'rgba(56,189,248,0.22)' : 'rgba(255,255,255,0.08)'
              };border:1px solid ${
                state.planTier === 'cloud-sub' ? 'rgba(56,189,248,0.55)' : 'rgba(255,255,255,0.18)'
              }" data-action="select-plan" data-plan="cloud-sub" data-platform="${platform}">
                <div style="display:flex;align-items:center;justify-content:space-between">
                  <strong style="font-size:13px">Cloud Sync+ 구독 (선택)</strong>
                  <span style="font-family:var(--font-mono);font-size:12.5px;font-weight:650;color:#7DD3FC">₩2,900 / 월</span>
                </div>
                <div style="font-size:11px;opacity:0.78;margin-top:4px;line-height:1.4">Pro 전체 혜택 + 멀티 폰/PC 자동 동기화 + 집 밖 원격 릴레이 제어 (경량 클라우드 서버 연동)</div>
              </button>

              <button style="text-align:left;padding:9px 12px;border-radius:14px;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.12)" data-action="select-plan" data-plan="free" data-platform="${platform}">
                <div style="display:flex;align-items:center;justify-content:space-between">
                  <span style="font-size:12px;font-weight:600">무료 플랜 유지</span>
                  <span class="meta-tag mono">₩0 · 기본 6개</span>
                </div>
              </button>
            </div>

            <div class="exec-actions-row">
              <button class="mini-action-btn" data-action="close-modal" data-platform="${platform}">구매 복원</button>
              <button class="mini-action-btn accent" data-action="close-modal" data-platform="${platform}">선택 적용</button>
            </div>
          </div>
        </div>
      `;
    }

    if (modal === 'qr') {
      return `
        <div class="mobile-sheet-backdrop" data-action="close-modal" data-platform="${platform}">
          <div class="mobile-sheet" onclick="event.stopPropagation()">
            <div class="sheet-handle"></div>
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px">
              <strong style="font-size:15px">컴퓨터 QR 스캔</strong>
              <button data-action="close-modal" data-platform="${platform}">${icon('close', 16)}</button>
            </div>
            <div style="background:#0B0D12;border:1px dashed var(--brand-accent-border);border-radius:16px;padding:18px;text-align:center;margin-bottom:12px">
              <div style="display:flex;justify-content:center;margin-bottom:10px">${renderQR()}</div>
              <div style="font-size:12px;font-weight:600">PC 화면의 단기 QR 코드를 프레임에 맞추세요</div>
              <div style="font-size:10.5px;opacity:0.6;margin-top:4px">화면을 회전해도 스캔 세션이 유지됩니다 · 포트 개방 없음</div>
            </div>
            <button class="mini-action-btn accent" style="width:100%" data-action="close-modal" data-platform="${platform}">연결 확인됨 · 닫기</button>
          </div>
        </div>
      `;
    }

    if (modal === 'undo-confirm') {
      const changed = state.pcs.win.volumeChangedExternally;
      return `
        <div class="mobile-sheet-backdrop" data-action="close-modal" data-platform="${platform}">
          <div class="mobile-sheet" onclick="event.stopPropagation()">
            <div class="sheet-handle"></div>
            <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;color:#FBBF24">
              ${icon('warn', 18)}
              <strong style="font-size:14.5px">이전 설정으로 되돌리기 확인</strong>
            </div>
            <p style="font-size:12px;line-height:1.5;opacity:0.8;margin:0 0 10px">
              ${
                changed
                  ? '프리셋 실행 이후 Windows에서 볼륨(42%)이 직접 변경되었습니다. 되돌리면 이전 볼륨(35%)과 기본 출력(스피커)으로 덮어씁니다.'
                  : '확인된 오디오 출력, 볼륨, 조명 밝기를 실행 직전 값으로 복원합니다.'
              }
              열어 둔 Steam 프로세스나 문서는 닫지 않습니다.
            </p>
            <div class="exec-actions-row">
              <button class="mini-action-btn" data-action="close-modal" data-platform="${platform}">취소</button>
              <button class="mini-action-btn accent" data-action="confirm-undo">확인 후 되돌리기</button>
            </div>
          </div>
        </div>
      `;
    }

    // Preset Editor Sheet
    const steps = [
      { id: 't1', order: '1 · 순차', title: 'Windows 기본 출력 → 헤드셋', cond: '미연결 시 중단' },
      { id: 't2', order: '2 · 순차', title: 'Windows 앱 열기 → Steam', cond: '1단계 성공 후 실행' },
      { id: 't3', order: '병렬', title: '책상 조명 그룹 → 밝기 30%', cond: 'BLE (독립 실행)' }
    ];
    return `
      <div class="mobile-sheet-backdrop" data-action="close-modal" data-platform="${platform}">
        <div class="mobile-sheet" onclick="event.stopPropagation()">
          <div class="sheet-handle"></div>
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px">
            <div>
              <strong style="font-size:15px">프리셋 편집 · 게임</strong>
              <div style="font-size:10.5px;opacity:0.58">저장 전 개별 동작 테스트 가능 · 회전 시 초안 유지</div>
            </div>
            <button data-action="close-modal" data-platform="${platform}">${icon('close', 16)}</button>
          </div>
          ${steps
            .map(st => {
              const tested = state.testStepStatus[st.id];
              return `
              <div style="padding:9px 10px;border-radius:12px;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.08);margin-bottom:7px;display:flex;align-items:center;justify-content:space-between;gap:8px">
                <div>
                  <div style="font-size:10px;font-family:var(--font-mono);color:var(--brand-accent-bright)">${st.order} · ${st.cond}</div>
                  <div style="font-size:12px;font-weight:600;margin-top:2px">${st.title}</div>
                </div>
                <button class="mini-action-btn" style="flex:0;padding:5px 9px;white-space:nowrap" data-action="test-step" data-step="${st.id}">
                  ${tested ? '통과됨' : '테스트'}
                </button>
              </div>`;
            })
            .join('')}
          <div class="exec-actions-row">
            <button class="mini-action-btn" data-action="close-modal" data-platform="${platform}">복제</button>
            <button class="mini-action-btn accent" data-action="close-modal" data-platform="${platform}">저장 후 홈에 표시</button>
          </div>
        </div>
      </div>
    `;
  }

  /* --- 5. Platform Renderers --- */
  function renderIOS() {
    const isLand = state.iosOrientation === 'landscape';
    const tabs = [
      { id: 'home', label: '홈', ico: 'home' },
      { id: 'pc', label: '컴퓨터', ico: 'monitor' },
      { id: 'lights', label: '조명', ico: 'bulb' },
      { id: 'settings', label: '설정', ico: 'gear' }
    ];

    return `
      <div class="ios-device ${isLand ? 'landscape' : ''}">
        <div class="ios-screen">
          <div class="ios-statusbar">
            <span>10:53</span>
            <div class="ios-dynamic-island"></div>
            <div class="ios-status-icons">
              <span>5G</span>
              <div class="ios-battery"><div class="ios-battery-fill"></div></div>
            </div>
          </div>

          <div class="ios-body">
            ${
              isLand
                ? `
              <aside class="ios-landscape-rail os-scroll">
                <div style="font-size:11px;font-weight:650;color:var(--ios-text-3);padding:2px 4px">연결된 기기</div>
                ${Object.values(state.pcs)
                  .map(
                    p => `
                  <button class="ios-pc-pill ${p.id === state.activePcId ? 'active' : ''}" style="flex:0" data-action="select-pc" data-pc="${p.id}">
                    <div style="text-align:left">
                      <div>${p.id === 'win' ? 'Windows PC' : 'MacBook Pro'}</div>
                      <span class="ios-pc-pill-sub">볼륨 ${p.volume}% · ${p.statusText}</span>
                    </div>
                    <span class="status-dot ok"></span>
                  </button>`
                  )
                  .join('')}
                <div style="font-size:11px;font-weight:650;color:var(--ios-text-3);padding:6px 4px 0">조명 요약</div>
                <div style="font-size:11.5px;padding:7px 9px;border-radius:10px;background:var(--ios-surface-2);display:flex;justify-content:space-between;align-items:center">
                  <span>책상 · 방 그룹</span>
                  <span class="status-inline ${getGroupLightSummary().tone}" style="font-size:10px">${getGroupLightSummary().label}</span>
                </div>
                <div class="ios-landscape-nav">
                  ${tabs
                    .map(
                      t => `<button class="${state.iosTab === t.id ? 'active' : ''}" data-action="set-tab" data-platform="ios" data-tab="${t.id}">${icon(t.ico, 15)}<span>${t.label}</span></button>`
                    )
                    .join('')}
                </div>
              </aside>`
                : ''
            }

            <main class="ios-content os-scroll">
              ${renderMobileTabContent('ios', state.iosTab, isLand)}
            </main>
          </div>

          ${
            !isLand
              ? `
            <nav class="ios-tabbar-float" aria-label="iOS Liquid Glass 하단 탭">
              ${tabs
                .map(
                  t => `
                <button class="ios-tab-btn ${state.iosTab === t.id ? 'active' : ''}" data-action="set-tab" data-platform="ios" data-tab="${t.id}">
                  ${icon(t.ico, 19)}
                  <span>${t.label}</span>
                </button>`
                )
                .join('')}
            </nav>`
              : ''
          }

          <div class="ios-home-indicator"></div>
          ${renderMobileModal('ios')}
        </div>
      </div>
    `;
  }

  function renderAndroid() {
    const isLand = state.androidOrientation === 'landscape';
    const tabs = [
      { id: 'home', label: '홈', ico: 'home' },
      { id: 'pc', label: '컴퓨터', ico: 'monitor' },
      { id: 'lights', label: '조명', ico: 'bulb' },
      { id: 'settings', label: '설정', ico: 'gear' }
    ];

    return `
      <div class="m3-device ${isLand ? 'landscape' : ''}">
        <div class="m3-screen">
          <div class="m3-statusbar">
            <span>10:53</span>
            <div class="m3-punchhole"></div>
            <span style="font-size:11px">Wi-Fi · 86%</span>
          </div>

          <div class="m3-body">
            ${
              isLand
                ? `
              <nav class="m3-rail" aria-label="Android 탐색 레일">
                ${tabs
                  .map(
                    t => `
                  <button class="m3-nav-item ${state.androidTab === t.id ? 'active' : ''}" data-action="set-tab" data-platform="android" data-tab="${t.id}">
                    <span class="m3-nav-pill">${icon(t.ico, 18)}</span>
                    <span style="font-size:10px">${t.label}</span>
                  </button>`
                  )
                  .join('')}
              </nav>
              <aside class="m3-landscape-side os-scroll">
                <div style="font-size:11px;font-weight:600;color:var(--m3-text-2);margin-bottom:8px">제어 대상 PC</div>
                ${Object.values(state.pcs)
                  .map(
                    p => `
                  <button style="width:100%;padding:9px 10px;border-radius:16px;margin-bottom:6px;text-align:left;background:${
                    p.id === state.activePcId ? 'var(--m3-primary-container)' : 'var(--m3-surface)'
                  };color:${p.id === state.activePcId ? 'var(--m3-on-primary-container)' : 'var(--m3-text)'}" data-action="select-pc" data-pc="${p.id}">
                    <div style="font-size:12px;font-weight:650">${p.id === 'win' ? 'Windows 데스크톱' : 'MacBook M2 Pro'}</div>
                    <div style="font-size:10px;opacity:0.75;margin-top:2px">볼륨 ${p.volume}% · ${p.statusText}</div>
                  </button>`
                  )
                  .join('')}
              </aside>`
                : ''
            }

            <main class="m3-content os-scroll">
              ${renderMobileTabContent('android', state.androidTab, isLand)}
            </main>
          </div>

          ${
            state.androidTab === 'home'
              ? `<button class="m3-fab" data-action="open-editor" data-platform="android" data-preset="game">${icon('plus', 17)} 프리셋</button>`
              : ''
          }

          ${
            !isLand
              ? `
            <nav class="m3-navbar-float" aria-label="Android One UI · Material 3 하단 네비게이션">
              ${tabs
                .map(
                  t => `
                <button class="m3-nav-item ${state.androidTab === t.id ? 'active' : ''}" data-action="set-tab" data-platform="android" data-tab="${t.id}">
                  <span class="m3-nav-pill">${icon(t.ico, 18)}</span>
                  <span>${t.label}</span>
                </button>`
                )
                .join('')}
            </nav>`
              : ''
          }

          ${renderMobileModal('android')}
        </div>
      </div>
    `;
  }

  function renderDesktopMainContent(osKey, tab) {
    const isWin = osKey === 'windows';
    const pc = isWin ? state.pcs.win : state.pcs.mac;
    const cardCls = isWin ? 'win-card' : 'mac-card';
    const btnCls = isWin ? 'win-btn' : 'mac-btn';
    const relayOk = state.phoneRelayOnline;

    if (tab === 'dashboard') {
      return `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px">
          <div>
            <h3 style="margin:0;font-size:17px;font-weight:650">${pc.name}</h3>
            <div style="font-size:11.5px;opacity:0.6;margin-top:2px">모바일 프리셋 동기화: ${pc.syncStatus}</div>
          </div>
          <span class="status-inline ${relayOk ? 'ok' : 'warn'}">${relayOk ? '신우의 iPhone 연결됨' : '폰 앱 미연결'}</span>
        </div>

        <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;margin-bottom:12px">
          ${state.presets
            .slice(0, 4)
            .map(
              p => `
            <button class="${cardCls}" style="margin:0;text-align:left;cursor:pointer;border-color:${
              p.status === 'partial' ? 'rgba(251,191,36,0.42)' : p.status === 'done' ? 'rgba(52,211,153,0.4)' : ''
            }" data-action="run-preset" data-preset="${p.id}" data-source="${osKey}">
              <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px">
                <span style="display:inline-flex;align-items:center;gap:7px;font-size:13px;font-weight:650">
                  ${icon(p.icon, 15)} ${p.name}
                </span>
                ${
                  p.status === 'partial'
                    ? `<span class="status-inline warn" style="font-size:10.5px">확인 필요</span>`
                    : p.status === 'done'
                    ? `<span class="status-inline ok" style="font-size:10.5px">실행됨</span>`
                    : `<span class="meta-tag">${p.targetPc === 'mac' ? 'Mac' : 'Windows'}</span>`
                }
              </div>
              <div style="font-size:11px;opacity:0.68">${p.summary}</div>
            </button>`
            )
            .join('')}
        </div>

        <div class="${cardCls}">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
            <strong style="font-size:12.5px">최근 실행 결과 · ${state.lastExecution.presetName}</strong>
            <span class="status-inline ${state.lastExecution.overall === 'done' ? 'ok' : 'warn'}">${state.lastExecution.overallLabel}</span>
          </div>
          ${state.lastExecution.steps
            .map(
              s => `
            <div class="exec-step-row">
              <span>${s.label}</span>
              <span class="status-inline ${s.state === 'ok' ? 'ok' : s.state === 'warn' ? 'warn' : 'err'}">${s.stateText}</span>
            </div>`
            )
            .join('')}
          ${
            state.lastExecution.steps.some(s => s.retriable)
              ? `<div style="margin-top:8px"><button class="${btnCls} primary" data-action="retry-failed">${icon('refresh', 13)} 실패 동작만 재시도</button></div>`
              : ''
          }
        </div>
      `;
    }

    if (tab === 'audio') {
      return `
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px">
          <h3 style="margin:0;font-size:17px;font-weight:650">오디오 · 등록 앱</h3>
          <button class="${btnCls}" title="시스템 기본 출력 전환 fallback">${isWin ? 'PC 소리 설정 열기' : 'macOS 사운드 설정'}</button>
        </div>

        <div class="${cardCls}">
          <div style="font-size:12px;font-weight:600;margin-bottom:8px">${pc.os} · 출력 장치</div>
          <div style="display:flex;flex-direction:column;gap:6px;margin-bottom:10px">
            ${pc.outputs
              .map(
                o => `
              <button style="width:100%;padding:8px 10px;border-radius:7px;display:flex;align-items:center;justify-content:space-between;background:${
                pc.activeOutput === o.id ? 'var(--brand-accent-soft)' : 'rgba(255,255,255,0.04)'
              };border:1px solid ${pc.activeOutput === o.id ? 'var(--brand-accent-border)' : 'transparent'}" data-action="switch-output" data-pc="${pc.id}" data-output="${o.id}">
                <span style="display:flex;align-items:center;gap:8px;font-size:12.5px">${icon(o.kind, 15)} ${o.name}</span>
                <span class="status-inline ${pc.activeOutput === o.id ? 'ok' : o.available ? 'muted' : 'err'}">${
                  pc.activeOutput === o.id ? '기본 출력' : o.available ? '사용 가능' : '미연결'
                }</span>
              </button>`
              )
              .join('')}
          </div>
          <div style="display:grid;grid-template-columns:1fr auto auto;gap:10px;align-items:center">
            <div style="display:flex;align-items:center;gap:8px">
              ${icon('volume', 15)}
              <input type="range" min="0" max="100" value="${pc.volume}" class="tactile-slider" data-action="slide-vol" data-pc="${pc.id}" />
              <span style="font-family:var(--font-mono);font-size:11.5px;width:34px">${pc.volume}%</span>
            </div>
            <button class="${btnCls}" data-action="toggle-out-mute" data-pc="${pc.id}">${pc.outputMuted ? '출력 해제' : '출력 음소거'}</button>
            <button class="${btnCls}" data-action="toggle-mic-mute" data-pc="${pc.id}">${pc.micMuted ? '마이크 해제' : '마이크 음소거'}</button>
          </div>
        </div>

        <div class="${cardCls}">
          <div style="font-size:12px;font-weight:600;margin-bottom:8px">허용된 실행 앱 목록 (명시적 화이트리스트)</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${pc.apps.map(a => `<span class="app-token">${a}</span>`).join('')}
          </div>
        </div>
      `;
    }

    if (tab === 'lights') {
      return `
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px">
          <h3 style="margin:0;font-size:17px;font-weight:650">조명 제어</h3>
          <span class="status-inline ${relayOk ? 'ok' : 'err'}">${relayOk ? '신우의 iPhone을 통해 연결' : '폰 앱을 열어 조명을 연결해 주세요'}</span>
        </div>

        ${
          !relayOk
            ? `<div class="${cardCls}" style="border-color:rgba(239,68,68,0.4);background:rgba(239,68,68,0.08)">
                <div style="font-size:12.5px;font-weight:650;color:#FCA5A5">BLE 중계 대기 불가 · 폰 앱이 닫혀 있습니다</div>
                <div style="font-size:11.5px;opacity:0.8;margin-top:3px">폰 앱을 열어 조명을 연결해 주세요. 요청은 나중에 자동 실행되지 않습니다. (Hue Bridge 직접 제어는 계속 사용 가능)</div>
              </div>`
            : ''
        }

        ${state.lights
          .map(l => {
            const blocked = l.transport === 'BLE' && !relayOk;
            return `
            <div class="${cardCls}" style="opacity:${blocked ? 0.58 : 1}">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:10px">
                <div>
                  <div style="display:flex;align-items:center;gap:7px">
                    <strong style="font-size:13px">${l.name}</strong>
                    <span class="meta-tag ${l.transport === 'Bridge' ? 'info' : 'accent'}">${
                      l.transport === 'Bridge' ? '· Hue Bridge 직접' : '· 폰 중계 BLE'
                    }</span>
                  </div>
                  <div style="font-size:11px;opacity:0.6;margin-top:2px">${
                    l.transport === 'Bridge' ? '로컬 API 직접 제어 · 폰 불필요' : relayOk ? '신우의 iPhone을 통해 연결' : '폰 연결 필요'
                  }</div>
                </div>
                <button class="os-switch ${l.on && l.connected && !blocked ? 'on' : ''}" data-action="toggle-light" data-light="${l.id}" ${blocked ? 'disabled' : ''}></button>
              </div>
              <div style="display:flex;align-items:center;gap:10px;margin-top:9px">
                <input type="range" min="0" max="100" value="${l.brightness}" class="tactile-slider" data-action="slide-light" data-light="${l.id}" ${blocked ? 'disabled' : ''} />
                <span style="font-family:var(--font-mono);font-size:11.5px;width:34px">${l.brightness}%</span>
              </div>
            </div>`;
          })
          .join('')}
      `;
    }

    // Pairing & Sync tab
    return `
      <h3 style="margin:0 0 12px;font-size:17px;font-weight:650">QR 페어링 · 동기화</h3>
      <div class="${cardCls}" style="display:flex;align-items:center;gap:16px">
        ${renderQR()}
        <div>
          <div style="font-size:13.5px;font-weight:650">이 컴퓨터를 모바일 앱에 연결</div>
          <p style="font-size:11.5px;opacity:0.7;margin:5px 0 10px;line-height:1.45">
            iPhone 또는 Android 앱의 <strong>기기 추가 → 컴퓨터</strong>에서 이 단기 QR을 스캔하세요. 로컬 네트워크 암호화 세션을 사용하며 외부 포트를 열지 않습니다.
          </p>
          <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
            <span class="status-inline ok">로컬 Wi-Fi 준비됨</span>
            <span class="meta-tag mono">ID · ${isWin ? 'WIN-DESK-01' : 'MAC-M2P-02'}</span>
          </div>
        </div>
      </div>

      <div class="${cardCls}">
        <div style="font-size:12.5px;font-weight:650;margin-bottom:6px">연결된 모바일 기기</div>
        <div class="exec-step-row">
          <span>신우의 iPhone 16 Pro (기준 저장소 · BLE 담당)</span>
          <span class="status-inline ${relayOk ? 'ok' : 'warn'}">${relayOk ? '연결됨' : '오프라인'}</span>
        </div>
        <div class="exec-step-row">
          <span>Galaxy S22 (보조 리모컨)</span>
          <span class="status-inline muted">대기 중</span>
        </div>
      </div>
    `;
  }

  function renderQuickPopoverInner(osKey) {
    const isWin = osKey === 'windows';
    const pc = isWin ? state.pcs.win : state.pcs.mac;
    const activeOut = pc.outputs.find(o => o.id === pc.activeOutput);
    const relayOk = state.phoneRelayOnline;

    return `
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px">
        <div style="display:flex;align-items:center;gap:7px">
          <span class="status-dot ok"></span>
          <strong style="font-size:13px">Control Unit</strong>
        </div>
        <span class="status-inline ${relayOk ? 'ok' : 'err'}" style="font-size:10.5px">${relayOk ? '신우의 iPhone 연결' : '폰 앱 열기 필요'}</span>
      </div>

      <div style="padding:9px 10px;border-radius:8px;background:rgba(255,255,255,0.05);margin-bottom:9px">
        <div style="font-size:10.5px;opacity:0.58;margin-bottom:3px">현재 출력 장치</div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
          <span style="font-size:12px;font-weight:600;display:flex;align-items:center;gap:6px">${icon(activeOut?.kind || 'speaker', 14)} ${activeOut?.name}</span>
          <span style="font-family:var(--font-mono);font-size:11px">${pc.outputMuted ? 'MUTE' : pc.volume + '%'}</span>
        </div>
      </div>

      <div style="font-size:10.5px;opacity:0.58;margin-bottom:6px">즐겨찾기 프리셋</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:10px">
        ${state.presets
          .slice(0, 4)
          .map(
            p => `
          <button style="padding:8px 9px;border-radius:8px;background:rgba(255,255,255,0.06);border:1px solid ${
            p.status === 'partial' ? 'rgba(245,158,11,0.45)' : 'rgba(255,255,255,0.06)'
          };display:flex;align-items:center;gap:7px;font-size:12px;font-weight:600;text-align:left" data-action="run-preset" data-preset="${p.id}" data-source="${osKey}">
            ${icon(p.icon, 14)} <span>${p.name}</span>
          </button>`
          )
          .join('')}
      </div>

      <div style="font-size:10.5px;opacity:0.58;margin-bottom:6px">조명 그룹</div>
      <div style="display:flex;flex-direction:column;gap:6px">
        <div style="padding:8px 10px;border-radius:8px;background:rgba(255,255,255,0.045);display:flex;align-items:center;justify-content:space-between">
          <div>
            <div style="font-size:12px;font-weight:600">책상 조명 <span class="meta-tag accent" style="margin-left:4px">BLE</span></div>
            <div style="font-size:10px;opacity:0.62">${relayOk ? '신우의 iPhone을 통해 연결' : '폰 앱을 열어 조명을 연결해 주세요'}</div>
          </div>
          <button class="os-switch ${state.lights[0].on && relayOk ? 'on' : ''}" data-action="toggle-light" data-light="desk-bar" ${!relayOk ? 'disabled' : ''}></button>
        </div>

        <div style="padding:8px 10px;border-radius:8px;background:rgba(255,255,255,0.045);display:flex;align-items:center;justify-content:space-between">
          <div>
            <div style="font-size:12px;font-weight:600">방 천장 그룹 <span class="meta-tag info" style="margin-left:4px">Bridge</span></div>
            <div style="font-size:10px;opacity:0.62">로컬 네트워크 직접 제어</div>
          </div>
          <button class="os-switch ${state.lights[2].on ? 'on' : ''}" data-action="toggle-light" data-light="room-bridge"></button>
        </div>
      </div>
    `;
  }

  function renderWindows() {
    const navItems = [
      { id: 'dashboard', label: '대시보드', ico: 'home' },
      { id: 'audio', label: '오디오 · 앱', ico: 'volume' },
      { id: 'lights', label: '조명', ico: 'bulb' },
      { id: 'pair', label: 'QR 연결 · 동기화', ico: 'qr' }
    ];

    return `
      <div class="win-desktop-stage">
        <div class="win-workspace">
          <!-- Main Windows 11 Fluent 2 Window -->
          <section class="win-window" aria-label="Windows 11 Control Unit 창">
            <div class="win-titlebar">
              <div class="win-title-left">
                <div class="brand-mark" style="width:18px;height:18px;border-radius:4px">
                  <div class="brand-mark-grid" style="grid-template-columns:repeat(2,4px);gap:1.5px">
                    <span class="brand-mark-cell lit" style="width:4px;height:4px"></span>
                    <span class="brand-mark-cell" style="width:4px;height:4px"></span>
                    <span class="brand-mark-cell" style="width:4px;height:4px"></span>
                    <span class="brand-mark-cell" style="width:4px;height:4px"></span>
                  </div>
                </div>
                <span>ORVENIC Control Unit — Windows 11</span>
              </div>
              <div class="win-captions">
                <span class="win-cap-btn">─</span>
                <span class="win-cap-btn">□</span>
                <span class="win-cap-btn close">✕</span>
              </div>
            </div>

            <div class="win-shell-body">
              <aside class="win-nav-rail">
                ${navItems
                  .map(
                    n => `
                  <button class="win-nav-item ${state.winTab === n.id ? 'active' : ''}" data-action="set-tab" data-platform="windows" data-tab="${n.id}">
                    ${icon(n.ico, 15)} <span>${n.label}</span>
                  </button>`
                  )
                  .join('')}
                <div style="margin-top:auto;padding:10px;border-radius:7px;background:rgba(255,255,255,0.035);font-size:10.5px;color:var(--win-text-2)">
                  <div style="font-weight:600;margin-bottom:3px">백그라운드 수신 중</div>
                  <div>로컬 Wi-Fi · 트레이 상주</div>
                </div>
              </aside>
              <div class="win-main-pane os-scroll">
                ${renderDesktopMainContent('windows', state.winTab)}
              </div>
            </div>
          </section>

          <!-- Windows 11 System Tray Quick Flyout -->
          <aside class="win-tray-flyout" aria-label="Windows 트레이 빠른 제어 플라이아웃">
            <div style="font-size:10px;font-family:var(--font-mono);color:var(--brand-accent-bright);margin-bottom:6px">SYSTEM TRAY FLYOUT</div>
            ${renderQuickPopoverInner('windows')}
          </aside>
        </div>

        <!-- Windows 11 Taskbar -->
        <div class="win-taskbar">
          <div style="opacity:0.75">맑음 12°C</div>
          <div class="win-taskbar-center">
            <div class="win-tb-icon" style="color:#60A5FA">${icon('app', 16)}</div>
            <div class="win-tb-icon active" style="color:var(--brand-accent-bright)">${icon('sliders', 16)}</div>
            <div class="win-tb-icon">${icon('gamepad', 16)}</div>
          </div>
          <div class="win-tray-cluster">
            <span class="win-tray-badge">${icon('sliders', 12)} Control Unit</span>
            <span>${icon('volume', 14)}</span>
            <span style="text-align:right;line-height:1.2">오전 10:53<br><span style="font-size:10px;opacity:0.65">2026-12-08</span></span>
          </div>
        </div>
      </div>
    `;
  }

  function renderMacOS() {
    const navItems = [
      { id: 'dashboard', label: '대시보드', ico: 'home' },
      { id: 'audio', label: '오디오 · 앱', ico: 'volume' },
      { id: 'lights', label: '조명', ico: 'bulb' },
      { id: 'pair', label: 'QR 연결 · 동기화', ico: 'qr' }
    ];

    return `
      <div class="mac-desktop-stage">
        <!-- macOS Top Menu Bar -->
        <div class="mac-menubar">
          <div class="mac-menubar-left">
            <span class="mac-menubar-item bold"></span>
            <span class="mac-menubar-item bold">Control Unit</span>
            <span class="mac-menubar-item">파일</span>
            <span class="mac-menubar-item">기기</span>
            <span class="mac-menubar-item">윈도우</span>
          </div>
          <div class="mac-menubar-right">
            <span class="mac-menubar-extra-btn">${icon('sliders', 12)} Control Unit</span>
            <span>Wi-Fi</span>
            <span>화 12월 8일 오전 10:53</span>
          </div>
        </div>

        <div class="mac-workspace">
          <!-- macOS Main Vibrancy Window -->
          <section class="mac-window" aria-label="macOS Control Unit 창">
            <aside class="mac-sidebar">
              <div class="mac-traffic-lights">
                <span class="mac-dot red"></span>
                <span class="mac-dot yellow"></span>
                <span class="mac-dot green"></span>
              </div>
              <div class="mac-side-group">CONTROL UNIT</div>
              ${navItems
                .map(
                  n => `
                <button class="mac-side-item ${state.macTab === n.id ? 'active' : ''}" data-action="set-tab" data-platform="macos" data-tab="${n.id}">
                  ${icon(n.ico, 15)} <span>${n.label}</span>
                </button>`
                )
                .join('')}
              <div style="margin-top:auto;padding:9px;border-radius:8px;background:rgba(255,255,255,0.04);font-size:10.5px;color:var(--mac-text-2)">
                <div style="font-weight:600;margin-bottom:2px">메뉴 막대 상주</div>
                <div>Core Audio · 로컬 수신</div>
              </div>
            </aside>

            <div class="mac-main">
              <div class="mac-toolbar">
                <strong style="font-size:13.5px">MacBook M2 Pro</strong>
                <div style="display:flex;align-items:center;gap:8px">
                  <span class="status-inline ok">로컬 네트워크 허용됨</span>
                  <button class="mac-btn" data-action="set-tab" data-platform="macos" data-tab="pair">${icon('qr', 13)} QR 표시</button>
                </div>
              </div>
              <div class="mac-content os-scroll">
                ${renderDesktopMainContent('macos', state.macTab)}
              </div>
            </div>
          </section>

          <!-- macOS Menu Bar Extra Popover -->
          <aside class="mac-popover-wrap" aria-label="macOS 메뉴 막대 팝오버">
            <div class="mac-popover-caret"></div>
            <div class="mac-popover">
              <div style="font-size:10px;font-family:var(--font-mono);color:var(--brand-accent-bright);margin-bottom:6px">MENU BAR POPOVER</div>
              ${renderQuickPopoverInner('macos')}
            </div>
          </aside>
        </div>
      </div>
    `;
  }

  /* --- 6. Mount & Event Delegation --- */
  function renderAll() {
    document.querySelectorAll('[data-mount="ios"]').forEach(el => {
      el.innerHTML = renderIOS();
    });
    document.querySelectorAll('[data-mount="android"]').forEach(el => {
      el.innerHTML = renderAndroid();
    });
    document.querySelectorAll('[data-mount="windows"]').forEach(el => {
      el.innerHTML = renderWindows();
    });
    document.querySelectorAll('[data-mount="macos"]').forEach(el => {
      el.innerHTML = renderMacOS();
    });

    // Update studio control chip active states (only .ctrl-chip buttons so .scenario-btn keeps its label/meta layout)
    document.querySelectorAll('.ctrl-chip[data-ctrl="relay"]').forEach(btn => {
      btn.classList.toggle('active', state.phoneRelayOnline);
      btn.classList.toggle('danger-on', !state.phoneRelayOnline);
      btn.innerHTML = `${icon('phone', 13)} 폰 BLE 중계: ${state.phoneRelayOnline ? '연결됨' : '끊김 (오류 미리보기)'}`;
    });
    document.querySelectorAll('.ctrl-chip[data-ctrl="partial"]').forEach(btn => {
      btn.classList.toggle('active', state.simulatePartialFailure);
      btn.innerHTML = `${icon('warn', 13)} 부분 실패 시뮬레이션: ${state.simulatePartialFailure ? 'ON' : 'OFF'}`;
    });
    document.querySelectorAll('.ctrl-chip[data-ctrl="rotate-ios"]').forEach(btn => {
      btn.classList.toggle('active', state.iosOrientation === 'landscape');
      btn.innerHTML = `${icon('rotate', 13)} iOS ${state.iosOrientation === 'portrait' ? '세로 → 가로' : '가로 → 세로'}`;
    });
    document.querySelectorAll('.ctrl-chip[data-ctrl="rotate-android"]').forEach(btn => {
      btn.classList.toggle('active', state.androidOrientation === 'landscape');
      btn.innerHTML = `${icon('rotate', 13)} Android ${state.androidOrientation === 'portrait' ? '세로 → 가로' : '가로 → 세로'}`;
    });
    document.querySelectorAll('.ctrl-chip[data-ctrl="plan"]').forEach(btn => {
      const lbl = state.planTier === 'free' ? '무료(배너)' : state.planTier === 'pro-lifetime' ? 'Pro 평생' : 'Cloud+ 구독';
      btn.classList.toggle('active', state.planTier !== 'free');
      btn.innerHTML = `${icon('sliders', 13)} 플랜: ${lbl}`;
    });
  }

  document.addEventListener('click', e => {
    const target = e.target.closest('[data-action], [data-ctrl]');
    if (!target) return;

    const ctrl = target.getAttribute('data-ctrl');
    if (ctrl === 'plan') {
      state.planTier = state.planTier === 'free' ? 'pro-lifetime' : state.planTier === 'pro-lifetime' ? 'cloud-sub' : 'free';
      renderAll();
      return;
    }
    if (ctrl === 'relay') {
      state.phoneRelayOnline = !state.phoneRelayOnline;
      renderAll();
      return;
    }
    if (ctrl === 'partial') {
      state.simulatePartialFailure = !state.simulatePartialFailure;
      renderAll();
      return;
    }
    if (ctrl === 'rotate-ios') {
      state.iosOrientation = state.iosOrientation === 'portrait' ? 'landscape' : 'portrait';
      renderAll();
      return;
    }
    if (ctrl === 'rotate-android') {
      state.androidOrientation = state.androidOrientation === 'portrait' ? 'landscape' : 'portrait';
      renderAll();
      return;
    }

    const action = target.getAttribute('data-action');
    const platform = target.getAttribute('data-platform');

    if (action === 'set-tab') {
      const tab = target.getAttribute('data-tab');
      if (platform === 'ios') state.iosTab = tab;
      if (platform === 'android') state.androidTab = tab;
      if (platform === 'windows') state.winTab = tab;
      if (platform === 'macos') state.macTab = tab;
      renderAll();
    } else if (action === 'select-pc') {
      state.activePcId = target.getAttribute('data-pc');
      renderAll();
    } else if (action === 'run-preset') {
      runPreset(target.getAttribute('data-preset'), target.getAttribute('data-source'));
    } else if (action === 'retry-failed') {
      retryFailedOnly();
    } else if (action === 'open-undo') {
      if (platform === 'ios') state.iosModal = 'undo-confirm';
      if (platform === 'android') state.androidModal = 'undo-confirm';
      renderAll();
    } else if (action === 'confirm-undo') {
      executeUndoConfirmed();
    } else if (action === 'open-editor') {
      if (platform === 'ios') state.iosModal = 'editor';
      if (platform === 'android') state.androidModal = 'editor';
      renderAll();
    } else if (action === 'open-qr') {
      if (platform === 'ios') state.iosModal = 'qr';
      if (platform === 'android') state.androidModal = 'qr';
      renderAll();
    } else if (action === 'open-paywall') {
      if (platform === 'ios') state.iosModal = 'paywall';
      if (platform === 'android') state.androidModal = 'paywall';
      renderAll();
    } else if (action === 'select-plan') {
      state.planTier = target.getAttribute('data-plan');
      renderAll();
    } else if (action === 'close-modal') {
      if (platform === 'ios') state.iosModal = 'none';
      if (platform === 'android') state.androidModal = 'none';
      renderAll();
    } else if (action === 'test-step') {
      const sid = target.getAttribute('data-step');
      state.testStepStatus[sid] = true;
      renderAll();
    } else if (action === 'toggle-out-mute') {
      const pc = state.pcs[target.getAttribute('data-pc')];
      if (pc) pc.outputMuted = !pc.outputMuted;
      renderAll();
    } else if (action === 'toggle-mic-mute') {
      const pc = state.pcs[target.getAttribute('data-pc')];
      if (pc) pc.micMuted = !pc.micMuted;
      renderAll();
    } else if (action === 'switch-output') {
      const pc = state.pcs[target.getAttribute('data-pc')];
      const outId = target.getAttribute('data-output');
      const out = pc?.outputs.find(o => o.id === outId);
      if (pc && out && out.available) {
        pc.activeOutput = outId;
        renderAll();
      }
    } else if (action === 'toggle-light') {
      const light = state.lights.find(l => l.id === target.getAttribute('data-light'));
      if (light && light.connected) {
        light.on = !light.on;
        renderAll();
      }
    } else if (action === 'reconnect-light') {
      const light = state.lights.find(l => l.id === target.getAttribute('data-light'));
      if (light) {
        light.connected = true;
        light.on = true;
        renderAll();
      }
    } else if (action === 'pick-color') {
      const light = state.lights.find(l => l.id === target.getAttribute('data-light'));
      if (light && light.supportsColor) {
        light.color = target.getAttribute('data-color');
        renderAll();
      }
    }
  });

  document.addEventListener('input', e => {
    const target = e.target;
    const action = target.getAttribute('data-action');
    if (action === 'slide-vol') {
      const pc = state.pcs[target.getAttribute('data-pc')];
      if (pc) {
        pc.volume = Number(target.value);
        pc.volumeChangedExternally = true;
        renderAll();
      }
    } else if (action === 'slide-light') {
      const light = state.lights.find(l => l.id === target.getAttribute('data-light'));
      if (light) {
        light.brightness = Number(target.value);
        if (light.brightness > 0) light.on = true;
        renderAll();
      }
    }
  });

  // Expose API for page-specific scenario triggers
  window.ORVENIC_DESIGN = {
    state,
    renderAll,
    runPreset,
    retryFailedOnly
  };

  document.addEventListener('DOMContentLoaded', renderAll);
})();
