/** 앱 뼈대: 스토어를 만들고, 화면 폭·글자 크기로 하단 탭 또는 왼쪽 레일을 고른다. */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  ActivityIndicator,
  PixelRatio,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, {
  Easing,
  Keyframe,
  ReduceMotion,
} from "react-native-reanimated";
import { StatusBar } from "expo-status-bar";
import { getLocales } from "expo-localization";
import {
  House,
  Lightbulb,
  Monitor,
  Settings as Gear,
  type LucideIcon,
} from "lucide-react-native";
import { App as Store, t, type MessageKey } from "@orvenic/core";
import type { Locale } from "@orvenic/protocol";
import { brand, layoutFor } from "@orvenic/ui-tokens";
import { createBackend, type MobileBackend } from "./backend";
import { demoBackend } from "./demo";
import { Deck } from "./deck";
import { Intro } from "./intro";
import { Computers, Editor, Home, Lights, Settings } from "./screens";
import { Sheets } from "./sheets";
import {
  Ambient,
  Btn,
  c,
  Icon,
  styles as s,
  UiContext,
  useReduceTransparency,
  type Ui,
} from "./ui";

type Tab = "home" | "computers" | "lights" | "settings";
const TABS: readonly { id: Tab; label: MessageKey; icon: LucideIcon }[] = [
  { id: "home", label: "tab.home", icon: House },
  { id: "computers", label: "tab.computers", icon: Monitor },
  { id: "lights", label: "tab.lights", icon: Lightbulb },
  { id: "settings", label: "tab.settings", icon: Gear },
];
const MAX_CONTENT = 640;

const systemLocale = (): Locale =>
  getLocales()[0]?.languageCode === "ko" ? "ko" : "en";

/** 인트로의 빛이 걷히는 동안 메인 화면이 살짝 떠오르며 나타난다(빛이 모인 가운데에서 펼쳐지는 느낌). */
const MAIN_ENTER = new Keyframe({
  0: { opacity: 0, transform: [{ translateY: 14 }, { scale: 0.985 }] },
  100: {
    opacity: 1,
    transform: [{ translateY: 0 }, { scale: 1 }],
    easing: Easing.bezier(0.23, 1, 0.32, 1),
  },
})
  .duration(520)
  .delay(240)
  .reduceMotion(ReduceMotion.System);

function Shell({
  store,
  backend,
  setDemoMode,
}: {
  store: Store;
  backend: MobileBackend;
  setDemoMode: (on: boolean) => void;
}) {
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const solid = useReduceTransparency();
  const [tab, setTab] = useState<Tab>("home");
  const [deck, setDeck] = useState(false);
  const locale = state.data.settings.locale;
  const layout = layoutFor(width, height, PixelRatio.getFontScale());
  const ui = useMemo<Ui>(
    () => ({
      app: store,
      state,
      backend,
      locale,
      tr: (key, params) => t(locale, key, params),
      layout,
      solid,
      setDemoMode,
    }),
    [store, state, backend, locale, layout, solid, setDemoMode],
  );

  useEffect(() => {
    if (!state.notice) return;
    const timer = setTimeout(() => store.dismissNotice(), 5000);
    return () => clearTimeout(timer);
  }, [state.notice, store]);

  const railWidth = layout.rail ? 88 : 0;
  const contentWidth =
    Math.min(MAX_CONTENT, width - railWidth - insets.left - insets.right) - 32;
  const screen = state.draft ? (
    <Editor />
  ) : tab === "home" ? (
    <Home width={contentWidth} onDeck={() => setDeck(true)} />
  ) : tab === "computers" ? (
    <Computers />
  ) : tab === "lights" ? (
    <Lights />
  ) : (
    <Settings />
  );

  const tabs = TABS.map(({ id, label, icon }) => {
    const on = id === tab && !state.draft;
    return (
      <Pressable
        key={id}
        accessibilityRole="tab"
        accessibilityState={{ selected: on }}
        accessibilityLabel={ui.tr(label)}
        onPress={() => {
          if (state.draft) store.discardDraft();
          setTab(id);
        }}
        style={layout.rail ? st.railItem : st.tabItem}
      >
        <Icon of={icon} size={22} color={on ? brand.accentBright : c.text3} />
        <Text style={[st.tabLabel, on && { color: c.text }]}>
          {ui.tr(label)}
        </Text>
      </Pressable>
    );
  });

  return (
    <UiContext.Provider value={ui}>
      <View style={[st.root, layout.rail && { flexDirection: "row" }]}>
        <Ambient />
        {deck && !state.draft ? (
          <Deck onClose={() => setDeck(false)} />
        ) : (
          <>
            {layout.rail && (
              <View
                style={[
                  st.rail,
                  { paddingTop: insets.top + 12, paddingLeft: insets.left },
                ]}
                accessibilityRole="tablist"
              >
                {tabs}
              </View>
            )}
            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={[
                st.scroll,
                {
                  paddingTop: insets.top + 12,
                  paddingBottom:
                    (layout.rail ? insets.bottom : 84 + insets.bottom) + 16,
                },
              ]}
              keyboardShouldPersistTaps="handled"
            >
              <View style={{ width: contentWidth }}>
                {backend.demo && (
                  <Text style={[s.meta, { marginBottom: 6 }]}>
                    {ui.tr("demo.label")}
                  </Text>
                )}
                {screen}
              </View>
            </ScrollView>
            {!layout.rail && (
              <View
                style={[st.tabBar, { paddingBottom: insets.bottom + 6 }]}
                accessibilityRole="tablist"
              >
                {tabs}
              </View>
            )}
          </>
        )}
        {state.notice && (
          <View
            style={[
              st.toast,
              { bottom: (layout.rail ? 16 : 92) + insets.bottom },
            ]}
            accessibilityLiveRegion="polite"
          >
            <Text style={[s.body, { flex: 1 }]}>
              {ui.tr(`notice.${state.notice.key}`)}
            </Text>
            <Btn onPress={() => store.dismissNotice()}>
              {ui.tr("common.close")}
            </Btn>
          </View>
        )}
        <Sheets />
      </View>
      <StatusBar style="light" />
    </UiContext.Provider>
  );
}

export function App() {
  const [ready, setReady] = useState<{
    store: Store;
    backend: MobileBackend;
  } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // 데모 모드: 가상의 PC·조명으로 바꾼다(스토어 심사용). 데모 데이터는 메모리에만 있고 실제 데이터와 섞이지 않는다.
  const [demoMode, setDemoMode] = useState(false);
  // 인트로: playing(덮고 있음) → leaving(걷히는 중, 메인을 그리기 시작) → done(오버레이 제거). 데모 전환 때는 다시 재생하지 않는다.
  const [intro, setIntro] = useState<"playing" | "leaving" | "done">("playing");
  useEffect(() => {
    let detach: (() => void) | undefined;
    setReady(null);
    void (async () => {
      const locale = systemLocale();
      const backend = demoMode
        ? demoBackend(locale)
        : await createBackend(locale);
      const store = new Store({
        surface: "mobile",
        computers: backend.computers,
        lights: backend.lights,
        storage: backend.storage,
        defaultLocale: locale,
        seed: backend.seed,
        pushFavorites: backend.pushFavorites,
        phoneId: backend.phoneId,
      });
      await store.init();
      detach = backend.attach(store);
      setReady({ store, backend });
      await store.refreshAll();
    })().catch((err: unknown) =>
      setFailed(err instanceof Error ? err.message : String(err)),
    );
    return () => detach?.();
  }, [demoMode]);
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        {intro !== "playing" &&
          (ready ? (
            <Animated.View
              style={{ flex: 1 }}
              entering={intro === "leaving" ? MAIN_ENTER : undefined}
            >
              <Shell
                store={ready.store}
                backend={ready.backend}
                setDemoMode={setDemoMode}
              />
            </Animated.View>
          ) : (
            <View
              style={[
                st.root,
                { alignItems: "center", justifyContent: "center" },
              ]}
            >
              {failed ? (
                <Text style={s.error}>{failed}</Text>
              ) : (
                <ActivityIndicator color={brand.accent} />
              )}
            </View>
          ))}
        {intro !== "done" && (
          <Intro
            locale={systemLocale()}
            backend={ready?.backend ?? null}
            failed={failed !== null}
            onLeave={() => setIntro("leaving")}
            onDone={() => setIntro("done")}
          />
        )}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: c.bg },
  scroll: { alignItems: "center", paddingHorizontal: 16 },
  rail: {
    width: 88,
    alignItems: "center",
    gap: 6,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderColor: c.line,
    backgroundColor: "rgba(21,23,28,0.6)",
  },
  railItem: {
    width: 72,
    minHeight: 60,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    borderRadius: 12,
  },
  tabBar: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: "row",
    paddingTop: 8,
    backgroundColor: "rgba(21,23,28,0.92)",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: c.line,
  },
  tabItem: {
    flex: 1,
    minHeight: 52,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
  },
  tabLabel: { color: c.text3, fontSize: 11, fontWeight: "600" },
  toast: {
    position: "absolute",
    left: 16,
    right: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 12,
    borderRadius: 14,
    backgroundColor: "#262A33",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.lineTop,
  },
});
