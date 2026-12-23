const isNative = typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform();

//  HAPTICS (feedback on button press)
export async function hapticFeedback(style = 'LIGHT') {
  if (!isNative) return;
  const { Haptics, ImpactStyle } = await import('@capacitor/haptics');
  await Haptics.impact({ style: ImpactStyle[style] });
}
