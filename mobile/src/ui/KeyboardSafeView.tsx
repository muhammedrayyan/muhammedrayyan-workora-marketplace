import { useEffect, useRef, useState, type ReactNode } from "react";
import { Keyboard, Platform, View, type KeyboardEvent, type ViewInstance, type StyleProp, type ViewStyle } from "react-native";

/**
 * Keeps its bottom edge above the on-screen keyboard on both platforms.
 *
 * React Native's KeyboardAvoidingView measures itself relative to its parent,
 * so below a navigation header it under-pads; and Android 15+ apps are
 * edge-to-edge, where the window no longer resizes for the keyboard. This view
 * measures itself in the window and pads by exactly the part the keyboard
 * covers, so composers and form buttons stay visible.
 */
export function KeyboardSafeView({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const ref = useRef<ViewInstance>(null);
  const [inset, setInset] = useState(0);

  useEffect(() => {
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const onShow = (event: KeyboardEvent) => {
      const keyboardTop = event.endCoordinates.screenY;
      const node = ref.current;
      if (!node) return;
      // Padding is inside the view, so its outer frame does not move: the
      // overlap is simply how far the view's bottom edge reaches below the keyboard's top.
      node.measureInWindow((_x: number, y: number, _width: number, height: number) => {
        setInset(Math.max(0, Math.round(y + height - keyboardTop)));
      });
    };
    const onHide = () => setInset(0);
    const show = Keyboard.addListener(showEvent, onShow);
    const hide = Keyboard.addListener(hideEvent, onHide);
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  return (
    <View ref={ref} style={[{ flex: 1 }, style, { paddingBottom: inset }]}>
      {children}
    </View>
  );
}
