import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import LottieView from 'lottie-react-native';
import { Check } from 'lucide-react-native';
import { theme } from './theme';

export type Completion = {
  title: string;
  message: string;
  points?: number;
};

export function CompletionModal({ completion, onClose }: { completion: Completion | null; onClose: () => void }) {
  const [reduceMotion, setReduceMotion] = useState(true);

  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then(enabled => { if (active) setReduceMotion(enabled); })
      .catch(error => console.warn('Could not read the reduce motion setting:', error));
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => { active = false; subscription.remove(); };
  }, []);

  return (
    <Modal visible={completion !== null} transparent animationType={reduceMotion ? 'none' : 'fade'} onRequestClose={onClose}>
      <View style={styles.overlay}>
        <ScrollView contentContainerStyle={styles.center} bounces={false}>
          <View style={styles.card} accessibilityViewIsModal>
            <View style={styles.art} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              {reduceMotion ? (
                <View style={styles.staticIcon}><Check size={52} strokeWidth={3} color={theme.blueDeep} /></View>
              ) : (
                <LottieView
                  source={require('../assets/chappi-success.json')}
                  autoPlay
                  loop={false}
                  style={styles.animation}
                />
              )}
            </View>
            <Text style={styles.title} accessibilityRole="header">{completion?.title}</Text>
            {completion?.points !== undefined && <Text style={styles.points}>+{completion.points.toLocaleString('en-NG')} points</Text>}
            <Text style={styles.message}>{completion?.message}</Text>
            <TouchableOpacity accessibilityRole="button" onPress={onClose} style={styles.button}>
              <Text style={styles.buttonText}>Done</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(11, 22, 64, 0.6)' },
  center: { flexGrow: 1, justifyContent: 'center', padding: 24 },
  card: { backgroundColor: '#FFFFFF', borderRadius: 32, padding: 24, alignItems: 'center', shadowColor: '#0B1640', shadowOpacity: 0.22, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 8 },
  art: { width: 150, height: 150, alignItems: 'center', justifyContent: 'center' },
  animation: { width: 150, height: 150 },
  staticIcon: { width: 92, height: 92, borderRadius: 46, backgroundColor: theme.yellow, alignItems: 'center', justifyContent: 'center' },
  title: { color: theme.ink, fontSize: 22, fontWeight: '800', textAlign: 'center', marginTop: 4 },
  points: { color: theme.blue, fontSize: 28, fontWeight: '800', textAlign: 'center', marginTop: 12 },
  message: { color: theme.muted, fontSize: 15, lineHeight: 22, textAlign: 'center', marginTop: 8 },
  button: { alignSelf: 'stretch', backgroundColor: theme.blue, borderRadius: 18, minHeight: 52, justifyContent: 'center', alignItems: 'center', marginTop: 24 },
  buttonText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
});
