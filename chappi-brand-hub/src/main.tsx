import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';

const apiUrl = import.meta.env.VITE_API_URL || '';

async function apiRequest(path: string, body: object, operatorSecret: string) {
  const response = await fetch(`${apiUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Chappi-Ops-Secret': operatorSecret },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Request failed');
  return result;
}

function App() {
  const [operatorSecret, setOperatorSecret] = useState('');
  const [brandId, setBrandId] = useState('');
  const [campaignName, setCampaignName] = useState('');
  const [campaignType, setCampaignType] = useState('points_on_purchase');
  const [productId, setProductId] = useState('');
  const [walletKobo, setWalletKobo] = useState('');
  const [shopperKobo, setShopperKobo] = useState('');
  const [merchantKobo, setMerchantKobo] = useState('');
  const [certificate, setCertificate] = useState('');
  const [campaignId, setCampaignId] = useState('');
  const [message, setMessage] = useState('');

  const createCampaign = async () => {
    try {
      const wallet = Number(walletKobo);
      const product = Number(productId);
      if (!campaignName.trim() || !brandId.trim() || !Number.isSafeInteger(product) || product <= 0 || !Number.isSafeInteger(wallet) || wallet <= 0) throw new Error('Complete campaign name, brand, product and wallet fields');
      const result = await apiRequest('/ops/campaigns', {
        brandId: brandId.trim(), campaignType, productId: product, name: campaignName.trim(), walletKobo: wallet,
        rewards: { shopperKobo: Number(shopperKobo) || 0, merchantKobo: Number(merchantKobo) || 0 },
        areaCodes: [],
      }, operatorSecret);
      setCampaignId(result.campaign.id);
      setMessage(`Campaign ${result.campaign.id} created and remains draft until FCCPC approval.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not create campaign');
    }
  };

  const submitCampaign = async () => {
    try {
      if (!campaignId || !certificate.trim()) throw new Error('Create a campaign and enter its FCCPC certificate reference');
      const result = await apiRequest(`/campaigns/${campaignId}/submit`, { fccpcCertificate: certificate.trim() }, operatorSecret);
      setMessage(`Campaign ${result.campaignId} is ${result.status}.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not submit campaign');
    }
  };

  const activateCampaign = async () => {
    try {
      if (!campaignId) throw new Error('Create a campaign first');
      const result = await apiRequest(`/ops/campaigns/${campaignId}/approve`, {}, operatorSecret);
      setMessage(`Campaign ${result.campaignId} is ${result.status}.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not approve campaign');
    }
  };

  const field = (label: string, value: string, setter: (value: string) => void, type = 'text') => <label style={{ display: 'block', marginTop: 12 }}>{label}<input type={type} value={value} onChange={event => setter(event.target.value)} style={{ display: 'block', width: '100%', padding: 12, marginTop: 6 }} /></label>;

  return <main style={{ maxWidth: 720, margin: '40px auto', fontFamily: 'system-ui', padding: 20 }}>
    <h1 style={{ color: '#205FF8' }}>Chappi Brand Hub</h1>
    <p>Campaigns must be prefunded and carry an FCCPC certificate before activation.</p>
    {field('Operator/brand workflow secret', operatorSecret, setOperatorSecret, 'password')}
    {field('Brand ID', brandId, setBrandId)}
    {field('Campaign name', campaignName, setCampaignName)}
    <label style={{ display: 'block', marginTop: 12 }}>Campaign type
      <select value={campaignType} onChange={event => setCampaignType(event.target.value)} style={{ display: 'block', width: '100%', padding: 12, marginTop: 6 }}>
        {['points_on_purchase','instant_discount','bundle','trial','repeat_purchase','sell_through_target','stocking','display'].map(type => <option key={type} value={type}>{type}</option>)}
      </select>
    </label>
    {field('Catalogue product ID', productId, setProductId, 'number')}
    {field('Prefunded wallet in kobo', walletKobo, setWalletKobo, 'number')}
    {field('Shopper reward per unit in kobo', shopperKobo, setShopperKobo, 'number')}
    {field('Merchant bonus per unit in kobo', merchantKobo, setMerchantKobo, 'number')}
    <button onClick={createCampaign} style={{ marginTop: 16, background: '#205FF8', color: 'white', border: 0, borderRadius: 8, padding: '12px 18px' }}>Create draft campaign</button>
    {campaignId && <>
      {field('FCCPC certificate reference', certificate, setCertificate)}
      <div style={{ display: 'flex', gap: 10, marginTop: 16 }}><button onClick={submitCampaign} style={{ background: '#0B1640', color: 'white', border: 0, borderRadius: 8, padding: '12px 18px' }}>Submit for approval</button><button onClick={activateCampaign} style={{ background: '#205FF8', color: 'white', border: 0, borderRadius: 8, padding: '12px 18px' }}>Operator activate</button></div>
    </>}
    {message && <p role="status" style={{ marginTop: 16 }}>{message}</p>}
  </main>;
}

createRoot(document.getElementById('root')!).render(<App />);
