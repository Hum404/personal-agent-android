import React, { useEffect, useLayoutEffect, useRef, useState, type PropsWithChildren } from 'react';
import {
  AccessibilityInfo, Animated, Easing, I18nManager, Platform, StyleSheet, View,
  type StyleProp, type ViewStyle,
} from 'react-native';

const native = Platform.OS !== 'web';
const isRTL = () => native ? I18nManager.isRTL :
  typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
export const materialMotion = {
  duration: { short: 150, medium: 300, long: 350 },
  easing: {
    standard: Easing.bezier(0.2, 0, 0, 1),
    enter: Easing.bezier(0.05, 0.7, 0.1, 1),
    exit: Easing.bezier(0.3, 0, 0.8, 0.15),
  },
  fadeThroughThreshold: 0.35,
};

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

// Items decide once on mount. Receipts updating or a thread being restored must
// never turn an existing message into a new entrance.
export function Arrival({ kind, children, play, reduced, style }: PropsWithChildren<{
  kind: 'sent' | 'reply' | 'suggestions'; play: boolean; reduced: boolean; style?: StyleProp<ViewStyle>;
}>) {
  const [progress] = useState(() => play && !reduced ? new Animated.Value(0) : null);
  const settled = useRef(false);
  useLayoutEffect(() => {
    if (!progress || settled.current) return;
    if (reduced) {
      settled.current = true;
      progress.setValue(1);
      return;
    }
    const animation = Animated.timing(progress, {
      toValue: 1, duration: kind === 'sent' ? materialMotion.duration.medium : materialMotion.duration.long,
      easing: kind === 'sent' ? materialMotion.easing.enter : materialMotion.easing.standard,
      useNativeDriver: native, isInteraction: false,
    });
    animation.start(({ finished }) => { if (finished) settled.current = true; });
    return () => animation.stop();
  }, [progress, kind, reduced]);
  if (!progress || reduced) return <View style={style}>{children}</View>;
  const sent = kind === 'sent';
  const direction = isRTL() ? -1 : 1;
  const interpolate = (start: number, end: number) =>
    progress.interpolate({ inputRange: [0, 1], outputRange: [start, end] });
  return <Animated.View style={[style, {
    opacity: progress.interpolate({ inputRange: [0, sent ? 0.58 : 0.85, 1], outputRange: [0, 1, 1] }),
    transformOrigin: sent ? (direction < 0 ? 'left bottom' : 'right bottom') : 'center',
    transform: [
      { translateX: interpolate((sent ? 12 : kind === 'reply' ? -16 : 0) * direction, 0) },
      { translateY: interpolate(sent ? 30 : kind === 'reply' ? 3 : 12, 0) },
      { scale: interpolate(sent ? 0.93 : 1, 1) },
    ],
  }]}>{children}</Animated.View>;
}

// Both text layers are present during the swap. The previous role leaves
// before the incoming name and heading settle, as in Material Fade Through.
export function RoleFadeThrough({ identity, play, reduced, children, style }: PropsWithChildren<{
  identity: string; play: boolean; reduced: boolean; style?: StyleProp<ViewStyle>;
}>) {
  const [progress] = useState(() => new Animated.Value(1));
  const last = useRef({ identity, children });
  const [outgoing, setOutgoing] = useState<React.ReactNode>(null);
  const animation = useRef<Animated.CompositeAnimation | null>(null);
  useLayoutEffect(() => {
    const previous = last.current;
    last.current = { identity, children };
    if (previous.identity === identity && (!reduced || !animation.current)) return;
    animation.current?.stop();
    if (reduced || !play) {
      animation.current = null;
      progress.setValue(1);
      setOutgoing(null);
      return;
    }
    setOutgoing(previous.children);
    progress.setValue(0);
    animation.current = Animated.timing(progress, {
      toValue: 1, duration: materialMotion.duration.long, easing: materialMotion.easing.standard,
      useNativeDriver: native, isInteraction: false,
    });
    animation.current.start(({ finished }) => {
      if (finished) {
        animation.current = null;
        setOutgoing(null);
      }
    });
  }, [children, identity, play, progress, reduced]);
  useEffect(() => () => animation.current?.stop(), []);
  const split = materialMotion.fadeThroughThreshold;
  return <View style={style}>
    <Animated.View style={outgoing && !reduced ? {
      opacity: progress.interpolate({ inputRange: [0, split, 1], outputRange: [0, 0, 1] }),
      transform: [{ scale: progress.interpolate({ inputRange: [0, split, 1], outputRange: [0.92, 0.92, 1] }) }],
      transformOrigin: isRTL() ? 'right center' : 'left center',
    } : undefined}>{children}</Animated.View>
    {outgoing && !reduced ? <Animated.View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      aria-hidden style={[StyleSheet.absoluteFill, {
        opacity: progress.interpolate({ inputRange: [0, split, 1], outputRange: [1, 0, 0] }),
      }]}>{outgoing}</Animated.View> : null}
  </View>;
}

// Changing the chip changes the height of the composer. Only this small slot's
// measured height needs the JS driver; the long chat list never reflows by hand.
export function SkillSlot({ children, play, reduced }: PropsWithChildren<{ play: boolean; reduced: boolean }>) {
  const visible = !!children;
  const [progress] = useState(() => new Animated.Value(visible ? 1 : 0));
  const [height, setHeight] = useState(0);
  const [retaining, setRetaining] = useState(visible);
  const previous = useRef(children);
  const lastVisible = useRef(visible);
  useLayoutEffect(() => { if (children) previous.current = children; }, [children]);
  const allow = useRef(play);
  allow.current = play;
  useLayoutEffect(() => {
    if (lastVisible.current === visible && !reduced) return;
    lastVisible.current = visible;
    if (visible) setRetaining(true);
    if (reduced || !allow.current) {
      progress.setValue(visible ? 1 : 0);
      if (!visible) setRetaining(false);
      return;
    }
    const animation = Animated.timing(progress, {
      toValue: visible ? 1 : 0, duration: visible ? materialMotion.duration.medium : 200,
      easing: visible ? materialMotion.easing.standard : materialMotion.easing.exit,
      useNativeDriver: false, isInteraction: false,
    });
    animation.start(({ finished }) => { if (finished && !visible) setRetaining(false); });
    return () => animation.stop();
  }, [progress, reduced, visible]);
  if (reduced) return visible ? <View>{children}</View> : null;
  if (!visible && !retaining) return null;
  return <Animated.View style={{ height: progress.interpolate({ inputRange: [0, 1], outputRange: [0, height] }), overflow: 'hidden' }}
    pointerEvents={visible ? 'auto' : 'none'} accessibilityElementsHidden={!visible}
    importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'} aria-hidden={!visible}>
    <Animated.View onLayout={event => setHeight(Math.ceil(event.nativeEvent.layout.height))}
      style={[s.measured, {
        opacity: progress.interpolate({ inputRange: [0, 0.18, 1], outputRange: [0, 0, 1] }),
        transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }],
      }]}>{visible ? children : previous.current}</Animated.View>
  </Animated.View>;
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
  measured: { position: 'absolute', left: 0, right: 0, top: 0 },
  dots: { flexDirection: 'row', alignItems: 'center', gap: 3, minHeight: 22 },
  dot: { width: 5, height: 5, borderRadius: 3 },
});
