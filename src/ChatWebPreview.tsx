import React, { useMemo, useRef, useState } from 'react';
import { requireNativeView, requireOptionalNativeModule } from 'expo';
import { Linking, Modal, Platform, StyleSheet, View, type ViewProps } from 'react-native';
import { ActivityIndicator, Button, IconButton, Text } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { AgentAction } from './engine';
import { colors as c, materialIcon } from './theme';

type WebAction = Extract<AgentAction, { type: 'search' | 'maps' }>;
type Props = {
  action: WebAction | null;
  onDismiss: () => void;
  onPreviewed: () => void;
  onExternalOpened: () => void;
};
type PageState = 'loading' | 'ready' | 'error';
type NativeStatus = { status: PageState | 'blocked' | 'history'; canGoBack: boolean; result?: string };
type NativeProps = ViewProps & {
  source: { url: string; article: string };
  backRequest: number;
  onStatus: (event: { nativeEvent: NativeStatus }) => void;
};
const Browser = Platform.OS === 'android' && requireOptionalNativeModule('AdaPreview')
  ? requireNativeView<NativeProps>('AdaPreview')
  : null;

function canonicalUrl(action: WebAction) {
  const query = encodeURIComponent(action.query);
  return action.type === 'maps' ? 'https://www.google.com/maps/search/?api=1&query=' + query
    : 'https://www.bing.com/search?q=' + query;
}

function hostname(url: string) {
  return /^https:\/\/([^/?#]+)/i.exec(url)?.[1] ?? '';
}

function PreviewSheet({ action, onPreviewed, onDismiss, onExternalOpened }: Omit<Props, 'action'> & { action: WebAction }) {
  const { bottom, top } = useSafeAreaInsets();
  const [article, setArticle] = useState('');
  const [page, setPage] = useState<PageState>('loading');
  const [result, setResult] = useState('');
  const [notice, setNotice] = useState('');
  const [canGoBack, setCanGoBack] = useState(false);
  const [backRequest, setBackRequest] = useState(0);
  const [generation, setGeneration] = useState(0);
  const previewed = useRef(false);
  const opening = useRef(false);
  const maps = action.type === 'maps';
  const title = article ? '阅读网页' : maps ? '地图预览' : '网页搜索';
  const url = canonicalUrl(action);
  const source = useMemo(() => ({ url, article }), [url, article]);

  function switchPage(destination: string) {
    setArticle(destination);
    setResult('');
    setNotice('');
    setPage('loading');
    setCanGoBack(false);
    setBackRequest(0);
    setGeneration((value) => value + 1);
  }

  function goBack() {
    if (canGoBack && page !== 'error') {
      setResult('');
      setNotice('');
      setBackRequest((value) => value + 1);
    } else if (article) switchPage('');
    else onDismiss();
  }

  function status({ nativeEvent: event }: { nativeEvent: NativeStatus }) {
    setCanGoBack(event.canGoBack);
    if (event.status === 'history') return;
    if (event.status === 'blocked') {
      const destination = event.result && hostname(event.result) ? event.result : '';
      setResult(destination);
      setNotice(destination ? '' : (article
        ? '这个网站的其他内容可用浏览器查看。'
        : '此链接无法在预览中打开。你可以在浏览器中继续。'));
      return;
    }
    setPage(event.status);
    if (event.status === 'loading') {
      setResult('');
      setNotice('');
    }
    if (event.status === 'ready' && !previewed.current) {
      previewed.current = true;
      onPreviewed();
    }
  }

  async function openExternal(target: string) {
    if (opening.current) return;
    opening.current = true;
    setNotice('');
    try {
      if (Platform.OS === 'web') {
        const tab = window.open('about:blank', '_blank');
        if (!tab) throw new Error('popup');
        tab.opener = null;
        tab.location.replace(target);
      } else await Linking.openURL(target);
      onExternalOpened();
    } catch {
      setNotice('未能打开。请检查设备是否有可用的浏览器或地图应用。');
    } finally {
      opening.current = false;
    }
  }

  const mapTarget = maps && !article && Platform.OS === 'android';
  const externalTarget = article || (mapTarget ? 'geo:0,0?q=' + encodeURIComponent(action.query) : url);
  return (
    <Modal animationType="slide" transparent visible onRequestClose={goBack} statusBarTranslucent>
      <View style={[s.backdrop, { paddingTop: Math.max(top, 20) + 16 }]}>
        <View style={[s.sheet, { paddingBottom: Math.max(bottom, 8) }]}>
          <View style={s.header}>
            <IconButton icon={materialIcon('arrow-back')} accessibilityLabel="返回" onPress={goBack} />
            <View style={s.heading}>
              <Text variant="titleMedium" style={s.dark}>{title}</Text>
              <Text variant="bodySmall" numberOfLines={2} style={s.muted}>{article ? hostname(article) + ' · ' + action.query : action.query}</Text>
            </View>
            <IconButton icon={materialIcon('close')} accessibilityLabel="关闭预览" onPress={onDismiss} />
          </View>
          {maps && /附近|near\s*me/i.test(action.query) && !article && (
            <Text variant="bodySmall" style={s.hint}>可在对话中加上城市或地标，以便查找附近地点。</Text>
          )}
          <View style={s.content}>
            {Browser && <Browser key={generation} source={source} backRequest={backRequest} onStatus={status} style={s.fill} />}
            {(!Browser || page !== 'ready') && (
              <View style={s.cover}>
                {Browser && page === 'loading' ? <>
                  <ActivityIndicator accessibilityLabel="正在加载" color={c.blue} />
                  <Text style={s.center}>正在加载{title}…</Text>
                </> : <>
                  <Text variant="titleMedium" style={s.center}>{Browser ? '暂时无法加载此页面' : '此设备可用浏览器查看'}</Text>
                  <Text style={s.center}>{Browser ? '请检查网络连接，或用下方按钮继续。' : '安卓应用可在对话内预览网页和地图。'}</Text>
                  {Browser && <Button mode="outlined" onPress={() => switchPage(article)}>重新加载</Button>}
                </>}
              </View>
            )}
          </View>
          {result ? (
            <View style={s.offer}>
              <Text variant="bodyMedium" numberOfLines={2} style={s.dark}>打开来自 {hostname(result)} 的结果？</Text>
              <View style={s.buttons}>
                <Button mode="contained" onPress={() => switchPage(result)}>在 Ada 中查看</Button>
                <Button onPress={() => void openExternal(result)}>用浏览器打开结果</Button>
              </View>
            </View>
          ) : null}
          {notice ? <Text accessibilityLiveRegion="polite" style={s.hint}>{notice}</Text> : null}
          <View style={s.footer}>
            <Button icon={materialIcon('open-in-new')} onPress={() => void openExternal(externalTarget)}>
              {mapTarget ? '用地图打开' : '用浏览器打开'}
            </Button>
            {mapTarget && <Button onPress={() => void openExternal(url)}>用浏览器打开</Button>}
          </View>
        </View>
      </View>
    </Modal>
  );
}

export default function ChatWebPreview({ action, ...callbacks }: Props) {
  return action ? <PreviewSheet key={action.type + ':' + action.query} action={action} {...callbacks} /> : null;
}

const s = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(21,27,35,0.38)' },
  sheet: { flex: 1, maxHeight: '96%', backgroundColor: c.white, borderTopLeftRadius: 22, borderTopRightRadius: 22, overflow: 'hidden' },
  header: { flexDirection: 'row', alignItems: 'center', paddingVertical: 5, paddingHorizontal: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: c.line },
  heading: { flex: 1, gap: 2 },
  dark: { color: c.ink },
  muted: { color: c.muted },
  content: { flex: 1, backgroundColor: c.white },
  fill: { flex: 1 },
  cover: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', backgroundColor: c.white, padding: 20, gap: 14 },
  center: { textAlign: 'center', color: c.body },
  offer: { paddingHorizontal: 16, paddingVertical: 9, gap: 6, backgroundColor: c.surface },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4 },
  hint: { color: c.body, fontSize: 13, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: c.surface },
  footer: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', padding: 6, borderTopWidth: StyleSheet.hairlineWidth, borderColor: c.line },
});
