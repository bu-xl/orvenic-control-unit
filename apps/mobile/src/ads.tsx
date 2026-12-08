/** 웹 미리보기(데모): 광고 SDK가 없다. 배너는 그리지 않고, 보상형은 광고 없이 바로 보상한다(데모 표시가 붙은 화면에서만 쓰인다). */
export async function prepareAds(): Promise<void> {}
export function Banner(): null {
  return null;
}
export const showRewarded = async (): Promise<boolean> => true;
