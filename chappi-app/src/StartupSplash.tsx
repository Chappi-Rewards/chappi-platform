import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Image, StatusBar, StyleSheet, View } from 'react-native';
import LottieView from 'lottie-react-native';
import { theme } from './theme';

export function StartupSplash({ onFinish }: { onFinish: () => void }) {
  const [animate, setAnimate] = useState(false);
  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;

  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then(reduced => {
        if (!active) return;
        if (reduced) onFinishRef.current();
        else setAnimate(true);
      })
      .catch(error => {
        console.warn('Could not read the reduce motion setting:', error);
        if (active) onFinishRef.current();
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const timeout = setTimeout(() => {
      console.warn('Splash screen did not finish in time.');
      onFinishRef.current();
    }, 6000);
    return () => clearTimeout(timeout);
  }, []);

  return (
    <View style={styles.container} accessible accessibilityLabel="Chappi, loading">
      <StatusBar hidden />
      {animate ? (
        <LottieView
          source={require('../assets/chappi-splash.json')}
          autoPlay
          loop={false}
          resizeMode="contain"
          style={styles.animation}
          onAnimationFinish={() => onFinishRef.current()}
          onAnimationFailure={error => {
            console.warn('Could not play the splash animation:', error);
            onFinishRef.current();
          }}
        />
      ) : (
        <Image source={require('../assets/chappi-splash-logo.png')} resizeMode="contain" style={styles.logo} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: theme.blue, alignItems: 'center', justifyContent: 'center' },
  animation: { width: '100%', height: '100%' },
  logo: { width: 200, height: 60 },
});
