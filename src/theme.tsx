import React from 'react';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { DefaultTheme } from '@react-navigation/native';
import { MD3LightTheme } from 'react-native-paper';

export const colors = {
  white: '#FFFFFF',
  ink: '#202124',
  body: '#444746',
  muted: '#5F6368',
  blue: '#0B57D0',
  lightBlue: '#D3E3FD',
  surface: '#EFF3F7',
  line: '#DADCE0',
  user: '#DCE9FA',
};

export type Glyph = React.ComponentProps<typeof MaterialIcons>['name'];

export function materialIcon(name: Glyph) {
  return ({ size, color }: { size: number; color: string }) => (
    <MaterialIcons name={name} size={size} color={color} />
  );
}

export const paperTheme = {
  ...MD3LightTheme,
  colors: {
    ...MD3LightTheme.colors,
    primary: colors.blue,
    primaryContainer: colors.lightBlue,
    onPrimaryContainer: '#041E49',
    secondaryContainer: '#E0EAF7',
    background: colors.surface,
    surface: colors.white,
    onSurface: colors.ink,
    onSurfaceVariant: colors.body,
    outline: colors.muted,
    outlineVariant: colors.line,
    backdrop: 'rgba(30,32,35,0.36)',
    elevation: { ...MD3LightTheme.colors.elevation, level3: '#F1F5FC' },
  },
};

export const navigationTheme = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    primary: colors.blue,
    background: colors.surface,
    card: colors.surface,
    text: colors.ink,
    border: colors.line,
  },
};
