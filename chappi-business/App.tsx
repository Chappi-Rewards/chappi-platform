import React, { useState } from 'react';
import { Alert, ScrollView, StatusBar, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import * as SecureStore from 'expo-secure-store';
import QRCode from 'react-native-qrcode-svg';

const API_URL = process.env.EXPO_PUBLIC_API_URL;

async function merchantRequest(path: string, options: { method?: 'GET'|'POST'; body?: object; key?: string } = {}) {
  if (!API_URL) throw new Error('Set EXPO_PUBLIC_API_URL');
  const key = options.key || await SecureStore.getItemAsync('chappi_merchant_key');
  const response = await fetch(`${API_URL}${path}`, {
    method: options.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'Merchant request failed');
  return body;
}

export default function App() {
  const [key, setKey] = useState('');
  const [signedIn, setSignedIn] = useState(false);
  const [reference, setReference] = useState('');
  const [productId, setProductId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unitPriceKobo, setUnitPriceKobo] = useState('');
  const [busy, setBusy] = useState(false);
  const [qrPayload, setQrPayload] = useState('');

  const signIn = async () => {
    if (!key.trim()) return Alert.alert('Merchant key required');
    try {
      await SecureStore.setItemAsync('chappi_merchant_key', key.trim());
      setSignedIn(true);
    } catch (error) {
      Alert.alert('Sign-in unavailable', error instanceof Error ? error.message : 'Unable to save credential');
    }
  };

  const createSale = async () => {
    const productIdNumber = Number(productId);
    const quantityNumber = Number(quantity);
    const unitPriceNumber = Number(unitPriceKobo);
    if (!reference.trim()) return Alert.alert('Invalid sale', 'Enter a transaction reference.');
    if (!Number.isSafeInteger(productIdNumber) || productIdNumber <= 0) return Alert.alert('Invalid sale', 'Enter the catalogue product ID.');
    if (!Number.isSafeInteger(quantityNumber) || quantityNumber <= 0) return Alert.alert('Invalid sale', 'Enter a positive whole quantity.');
    if (!Number.isSafeInteger(unitPriceNumber) || unitPriceNumber < 0) return Alert.alert('Invalid sale', 'Enter a whole-kobo unit price.');
    setBusy(true);
    try {
      const result = await merchantRequest('/merchant/sales', {
        method: 'POST', body: {
          reference: reference.trim(),
          channel: 'in_store',
          lines: [{ productId: productIdNumber, quantity: quantityNumber, unitPriceKobo: unitPriceNumber }],
        }, key,
      });
      setQrPayload(result.qrPayload);
    } catch (error) {
      Alert.alert('Sale unavailable', error instanceof Error ? error.message : 'Unable to create sale');
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.safe}>
        <StatusBar barStyle="dark-content" />
        <ScrollView contentContainerStyle={styles.content}>
          <Text style={styles.title}>Chappi for Business</Text>
          {!signedIn ? (
            <>
              <Text style={styles.label}>Merchant API key</Text>
              <TextInput style={styles.input} value={key} onChangeText={setKey} secureTextEntry placeholder="Secret key" />
              <TouchableOpacity style={styles.button} onPress={signIn}><Text style={styles.buttonText}>Continue</Text></TouchableOpacity>
            </>
          ) : (
            <>
              <Text style={styles.label}>Transaction reference</Text>
              <TextInput style={styles.input} value={reference} onChangeText={setReference} placeholder="POS reference" />
              <Text style={styles.label}>Catalogue product ID</Text>
              <TextInput style={styles.input} value={productId} onChangeText={setProductId} keyboardType="number-pad" placeholder="1" />
              <Text style={styles.label}>Quantity</Text>
              <TextInput style={styles.input} value={quantity} onChangeText={setQuantity} keyboardType="number-pad" placeholder="1" />
              <Text style={styles.label}>Unit price in kobo</Text>
              <TextInput style={styles.input} value={unitPriceKobo} onChangeText={setUnitPriceKobo} keyboardType="number-pad" placeholder="2599" />
              <TouchableOpacity style={styles.button} disabled={busy} onPress={createSale}><Text style={styles.buttonText}>{busy ? 'Creating...' : 'Create sale QR'}</Text></TouchableOpacity>
              {qrPayload ? <View style={styles.result}><Text style={styles.resultLabel}>Scan this sale QR</Text><View style={{ alignItems: 'center', marginVertical: 16 }}><QRCode value={qrPayload} size={220} /></View><Text selectable style={styles.resultText}>{qrPayload}</Text></View> : null}
            </>
          )}
        </ScrollView>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F8F9FC' },
  content: { padding: 20 },
  title: { fontSize: 24, fontWeight: '800', color: '#205FF8', marginBottom: 24 },
  label: { fontSize: 13, color: '#0B1640', marginBottom: 8, marginTop: 12, fontWeight: '700' },
  input: { height: 50, borderRadius: 10, backgroundColor: 'white', borderWidth: 1, borderColor: '#DCE3F0', paddingHorizontal: 14 },
  button: { height: 52, borderRadius: 10, backgroundColor: '#205FF8', alignItems: 'center', justifyContent: 'center', marginTop: 20 },
  buttonText: { color: 'white', fontWeight: '800' },
  result: { marginTop: 20, borderRadius: 12, backgroundColor: '#EAF0FF', padding: 16 },
  resultLabel: { fontWeight: '800', color: '#0B1640' },
  resultText: { marginTop: 8, color: '#4F5B7D' },
});
