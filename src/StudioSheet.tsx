import React, { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  Animated, Easing, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet,
  useWindowDimensions, View,
} from 'react-native';
import { Text, TouchableRipple } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { materialMotion } from './motion';
import { colors } from './theme';

const native = Platform.OS !== 'web';
export type StudioTab = 'agents' | 'skills';

// RN's accessibility and pointer props don't remove DOM descendants from the tab order.
function setWebInert(node: unknown, inert: boolean) {
  if (!native && typeof HTMLElement !== 'undefined' && node instanceof HTMLElement) node.inert = inert;
}

type SheetProps = {
  visible: boolean;
  reduced: boolean;
  onBack: () => void;
  renderPanel: (session: number) => ReactNode;
};

export function StudioSheet({ visible, reduced, onBack, renderPanel }: SheetProps) {
  const { width, height, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [retained, setRetained] = useState(visible);
  const [session, setSession] = useState({ open: visible, id: 0 });
  // A new opening is a new editing session, including when it interrupts a close.
  if (session.open !== visible) setSession({ open: visible, id: session.id + Number(visible) });

  const [travel] = useState(() => new Animated.Value(0));
  const [scrim] = useState(() => new Animated.Value(0));
  const [shown, setShown] = useState(false);
  const wide = width >= 650;
  const maxHeight = Math.max(160, height - Math.max(12, insets.top) - 10);
  const sheetHeight = Math.min(maxHeight, Math.round(height * (fontScale > 1.25 ? 0.87 : 0.76)), wide ? 670 : 720);

  useLayoutEffect(() => {
    if (visible) setRetained(true);
    if (reduced) {
      travel.setValue(visible ? 1 : 0);
      scrim.setValue(visible ? 1 : 0);
      if (!visible) { setRetained(false); setShown(false); }
      return;
    }
    // On Android the native modal becomes visible asynchronously. Wait for its actual
    // window before starting an entrance; a close-before-show should leave immediately.
    if (!shown) {
      if (!visible) setRetained(false);
      return;
    }
    let current = true;
    const timing = Animated.parallel([
      Animated.timing(travel, {
        toValue: visible ? 1 : 0, duration: visible ? 400 : 350,
        easing: visible ? materialMotion.easing.enter : materialMotion.easing.exit,
        useNativeDriver: native, isInteraction: false,
      }),
      Animated.timing(scrim, {
        toValue: visible ? 1 : 0, duration: visible ? 128 : 112, easing: Easing.linear,
        useNativeDriver: native, isInteraction: false,
      }),
    ]);
    timing.start(({ finished }) => {
      if (current && finished && !visible) {
        setRetained(false);
        setShown(false);
      }
    });
    return () => { current = false; timing.stop(); };
  }, [visible, reduced, shown, travel, scrim]);

  if (!visible && (!retained || reduced)) return null;
  return (
    <Modal transparent animationType="none" visible statusBarTranslucent navigationBarTranslucent
      onShow={() => setShown(true)} onRequestClose={() => { if (visible) onBack(); }}>
      <View style={styles.viewport} accessibilityViewIsModal onAccessibilityEscape={onBack}>
        <Animated.View testID="studio-scrim" style={[StyleSheet.absoluteFill, styles.scrim,
          { opacity: reduced ? 1 : scrim }]} />
        <Pressable style={StyleSheet.absoluteFill} onPress={() => { if (visible) onBack(); }}
          accessible={false} tabIndex={-1} />
        <KeyboardAvoidingView pointerEvents="box-none" behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.dock, { paddingTop: Math.max(10, insets.top), paddingHorizontal: Math.max(insets.left, insets.right) }]}>
          <Animated.View testID="studio-sheet" ref={node => setWebInert(node, !visible)}
            pointerEvents={visible ? 'auto' : 'none'} accessibilityElementsHidden={!visible} aria-hidden={!visible}
            importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
            style={[styles.sheet, { height: sheetHeight, paddingBottom: Math.max(10, insets.bottom),
              transform: [{ translateY: reduced ? 0 : travel.interpolate({ inputRange: [0, 1], outputRange: [sheetHeight, 0] }) }] }]}>
            {renderPanel(session.id)}
          </Animated.View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

export function StudioTabs({ tab, onChange, reduced }: {
  tab: StudioTab; onChange: (tab: StudioTab) => void; reduced: boolean;
}) {
  const target = Number(tab === 'skills');
  const [value] = useState(() => new Animated.Value(target));
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (reduced) { value.setValue(target); return; }
    const anim = Animated.timing(value, {
      toValue: target, duration: materialMotion.duration.medium, easing: materialMotion.easing.standard,
      useNativeDriver: native, isInteraction: false,
    });
    anim.start();
    return () => anim.stop();
  }, [target, reduced, value]);
  return (
    <View style={styles.tabs} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
      <Animated.View pointerEvents="none" testID="studio-tab-indicator" style={[styles.indicator, {
        width: Math.max(0, (width - 8) / 2),
        transform: [{ translateX: value.interpolate({ inputRange: [0, 1], outputRange: [0, Math.max(0, (width - 8) / 2)] }) }],
      }]} />
      {(['agents', 'skills'] as const).map((id) => (
        <TouchableRipple key={id} style={styles.tab} accessibilityRole="tab" accessibilityState={{ selected: tab === id }}
          accessibilityLabel={id === 'agents' ? 'Agent' : '技能'} onPress={() => onChange(id)}>
          <Text style={[styles.tabTitle, tab === id && styles.tabSelected]}>{id === 'agents' ? 'Agent' : '技能'}</Text>
        </TouchableRipple>
      ))}
    </View>
  );
}

type Frame = { key: string; rank: number; children: ReactNode };
export function StudioPages({ page, rank, reduced, children }: { page: string; rank: number; reduced: boolean; children: ReactNode }) {
  const last = useRef<Frame>({ key: page, rank, children });
  const [transition, setTransition] = useState<{ to: string; from: Frame | null; direction: number; t: Animated.Value }>(
    () => ({ to: page, from: null, direction: 1, t: new Animated.Value(1) }));
  if (transition.to !== page) {
    setTransition({ to: page, from: reduced ? null : last.current, direction: rank >= last.current.rank ? 1 : -1,
      t: new Animated.Value(reduced ? 1 : 0) });
  }
  useLayoutEffect(() => { last.current = { key: page, rank, children }; });
  useLayoutEffect(() => {
    if (!transition.from) return;
    const complete = () => setTransition(current => current === transition ? { ...current, from: null } : current);
    if (reduced) { transition.t.setValue(1); complete(); return; }
    const anim = Animated.timing(transition.t, {
      toValue: 1, duration: materialMotion.duration.medium, easing: materialMotion.easing.standard,
      useNativeDriver: native, isInteraction: false,
    });
    anim.start(({ finished }) => { if (finished) complete(); });
    return () => anim.stop();
  }, [transition, reduced]);
  const p = transition.t;
  const dist = transition.direction * 40;
  const animating = !!transition.from && !reduced;
  return (
    <View style={styles.pages}>
      {animating && transition.from && (
        <Animated.View key={transition.from.key} ref={node => setWebInert(node, true)} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
          aria-hidden style={[StyleSheet.absoluteFill, { opacity: p.interpolate({ inputRange: [0, 0.48, 1], outputRange: [1, 0, 0] }),
            transform: [{ translateX: p.interpolate({ inputRange: [0, 1], outputRange: [0, -dist] }) }] }]}>
          {transition.from.children}
        </Animated.View>
      )}
      <Animated.View key={page} ref={node => setWebInert(node, false)} testID="studio-panel-body" style={[styles.fill, animating && {
        opacity: p.interpolate({ inputRange: [0, 0.25, 1], outputRange: [0, 0.12, 1] }),
        transform: [{ translateX: p.interpolate({ inputRange: [0, 1], outputRange: [dist, 0] }) }],
      }]}>{children}</Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  viewport: { flex: 1 },
  scrim: { backgroundColor: 'rgba(15, 22, 33, 0.32)' },
  dock: { flex: 1, justifyContent: 'flex-end', alignItems: 'center' },
  sheet: { width: '100%', maxWidth: 620, maxHeight: '100%', flexShrink: 1, borderTopLeftRadius: 28,
    borderTopRightRadius: 28, overflow: 'hidden', backgroundColor: '#F1F5FA', paddingTop: 12 },
  tabs: { flexDirection: 'row', padding: 4, alignItems: 'stretch', borderRadius: 24,
    backgroundColor: '#E1E8F1', marginHorizontal: 18, marginVertical: 8 },
  indicator: { position: 'absolute', top: 4, bottom: 4, left: 4, backgroundColor: '#CDDEF8', borderRadius: 20 },
  tab: { flex: 1, minHeight: 40, borderRadius: 20, justifyContent: 'center', alignItems: 'center', paddingVertical: 6 },
  tabTitle: { fontSize: 15, lineHeight: 21, fontWeight: '500', color: colors.body },
  tabSelected: { color: '#103C74', fontWeight: '600' },
  pages: { flex: 1, minHeight: 0, overflow: 'hidden' },
  fill: { flex: 1, minHeight: 0 },
});
