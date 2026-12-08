/**
 * AdMob 배너·보상형. 순서: UMP 동의(유럽 등) → iOS ATT → SDK 초기화.
 * 광고 단위 ID를 넣지 않으면 Google 테스트 광고 단위를 쓴다(실제 수익 없음, 정책 위반 없음).
 */
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import mobileAds, { AdEventType, AdsConsent, BannerAd, BannerAdSize, RewardedAd, RewardedAdEventType, TestIds } from 'react-native-google-mobile-ads';
import { getTrackingPermissionsAsync, requestTrackingPermissionsAsync } from 'expo-tracking-transparency';

const BANNER_ID = process.env.EXPO_PUBLIC_ADMOB_BANNER_ID || TestIds.ADAPTIVE_BANNER;
const REWARDED_ID = process.env.EXPO_PUBLIC_ADMOB_REWARDED_ID || TestIds.REWARDED;

let ready: Promise<{ canRequest: boolean; personalized: boolean }> | null = null;

export function prepareAds(): Promise<{ canRequest: boolean; personalized: boolean }> {
  ready ??= (async () => {
    const consent = await AdsConsent.gatherConsent().catch(() => null);
    const canRequest = consent?.canRequestAds ?? false;
    let tracking = await getTrackingPermissionsAsync();
    if (canRequest && tracking.canAskAgain && !tracking.granted) tracking = await requestTrackingPermissionsAsync();
    if (canRequest) await mobileAds().initialize();
    return { canRequest, personalized: tracking.granted };
  })();
  return ready;
}

export function Banner() {
  const [state, setState] = useState<{ canRequest: boolean; personalized: boolean } | null>(null);
  useEffect(() => {
    void prepareAds().then(setState, () => setState({ canRequest: false, personalized: false }));
  }, []);
  if (!state?.canRequest) return null;
  return (
    <View style={{ alignItems: 'center', marginTop: 8 }}>
      <BannerAd unitId={BANNER_ID} size={BannerAdSize.ANCHORED_ADAPTIVE_BANNER} requestOptions={{ requestNonPersonalizedAdsOnly: !state.personalized }} />
    </View>
  );
}

/** 광고를 끝까지 보면 true. 불러오지 못했거나 중간에 닫으면 false. */
export async function showRewarded(): Promise<boolean> {
  const { canRequest, personalized } = await prepareAds();
  if (!canRequest) return false;
  return new Promise((resolve) => {
    const ad = RewardedAd.createForAdRequest(REWARDED_ID, { requestNonPersonalizedAdsOnly: !personalized });
    let earned = false;
    const done = (value: boolean) => {
      for (const off of subs) off();
      resolve(value);
    };
    const subs = [
      ad.addAdEventListener(RewardedAdEventType.LOADED, () => void ad.show()),
      ad.addAdEventListener(RewardedAdEventType.EARNED_REWARD, () => {
        earned = true;
      }),
      ad.addAdEventListener(AdEventType.CLOSED, () => done(earned)),
      ad.addAdEventListener(AdEventType.ERROR, () => done(false)),
    ];
    ad.load();
  });
}
