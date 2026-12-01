import React, { useEffect, useRef, useState, type PropsWithChildren } from 'react';
import {
  AccessibilityInfo, Animated, Easing, Platform, StyleSheet, View,
  type StyleProp, type ViewStyle,
} from 'react-native';

const native = Platform.OS !== 'web';
const media = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  ? window.matchMedia('(prefers-reduced-motion: reduce)') : undefined;

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => native || (media()?.matches ?? true));
  useEffect(() => {
    if (!native) {
      const query = media();
      if (!query) return;
      const update = () => setReduced(query.matches);
      update();
      query.addEventListener('change', update);
      return () => query.removeEventListener('change', update);
    }
    let current = true;
    let changed = false;
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (value) => {
      changed = true;
      setReduced(value);
    });
    AccessibilityInfo.isReduceMotionEnabled().then(value => {
      if (current && !changed) setReduced(value);
    }).catch(() => {});
    return () => { current = false; subscription.remove(); };
  }, []);
  return reduced;
}

// A keyed item decides on mount whether it is new. Refreshing chat history or
// changing a receipt's status never starts its entrance again.
export function Enter({ children, play, reduced, style, distance = 8 }: PropsWithChildren<{
  play: boolean; reduced: boolean; style?: StyleProp<ViewStyle>; distance?: number;
}>) {
  const active = useRef(play && !reduced);
  const [value] = useState(() => active.current ? new Animated.Value(0) : null);
  useEffect(() => {
    if (!value || !active.current) return;
    if (reduced) {
      active.current = false;
      value.setValue(1);
      return;
    }
    const enter = Animated.timing(value, {
      toValue: 1, duration: 210, easing: Easing.out(Easing.cubic),
      useNativeDriver: native, isInteraction: false,
    });
    enter.start(({ finished }) => { if (finished) active.current = false; });
    return () => enter.stop();
  }, [reduced, value]);
  if (!value || reduced) return <View style={style}>{children}</View>;
  return <Animated.View style={[style, {
    opacity: value,
    transform: [{ translateY: value.interpolate({ inputRange: [0, 1], outputRange: [distance, 0] }) }],
  }]}>{children}</Animated.View>;
}

export function ThinkingDots({ reduced, color }: { reduced: boolean; color: string }) {
  const [phase] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduced) return;
    const pulse = Animated.loop(Animated.timing(phase, {
      toValue: 1, duration: 1100, easing: Easing.linear, isInteraction: false, useNativeDriver: native,
    }));
    pulse.start();
    return () => { pulse.stop(); phase.setValue(0); };
  }, [phase, reduced]);
  return (
    <View style={s.dots} accessible={false} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {[0, 1, 2].map(index => {
        const peak = 0.22 + index * 0.17;
        const wave = (low: number, high: number) => phase.interpolate({
          inputRange: [0, peak - 0.18, peak, peak + 0.18, 1], outputRange: [low, low, high, low, low],
        });
        return <Animated.View key={index} style={[s.dot, { backgroundColor: color }, !reduced && {
          opacity: wave(0.45, 1), transform: [{ translateY: wave(0, -3) }],
        }]} />;
      })}
    </View>
  );
}

const s = StyleSheet.create({
  dots: { flexDirection: 'row', alignItems: 'center', gap: 3, minHeight: 22 },
  dot: { width: 5, height: 5, borderRadius: 3 },
});
