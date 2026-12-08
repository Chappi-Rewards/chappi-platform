import { generateKeyPairSync, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { channelAdapters } from '../apps/api/src/adapters.js';
import {
  AfricasTalkingSms,
  FakeChannel,
  FcmPush,
  ProviderChain,
  TermiiSms,
  WhatsAppCloud,
  type Fetch,
  type Outgoing,
} from '../apps/api/src/modules/notifications/index.js';

type Call = { url: string; init: RequestInit };

// A stand-in for the network: records each request and answers from the queue, as the
// provider documents its answers.
function network(...answers: { status?: number; body: unknown }[]) {
  const calls: Call[] = [];
  const fetchFn: Fetch = async (url, init) => {
    calls.push({ url: String(url), init: init ?? {} });
    const answer = answers.shift() ?? {
      status: 500,
      body: { error: 'no answer queued' },
    };
    return new Response(JSON.stringify(answer.body), {
      status: answer.status ?? 200,
    });
  };
  return { calls, fetchFn };
}

const code: Outgoing = {
  to: { phone: '+2348030000002', pushTokens: ['device-a', 'device-b'] },
  text: 'Your Chappi code is 246810.',
  template: 'sign_in_code',
  data: { code: '246810' },
};

describe('Termii', () => {
  it('sends on the DND route and returns the message id', async () => {
    const net = network({
      body: {
        message_id: 1690896018417588518n.toString(),
        message: 'Successfully Sent',
      },
    });
    const termii = new TermiiSms(
      {
        apiKey: 'key',
        senderId: 'Chappi',
        baseUrl: 'https://api.ng.termii.com',
      },
      net.fetchFn,
    );
    await expect(termii.send(code)).resolves.toEqual({
      providerRef: '1690896018417588518',
    });
    expect(net.calls[0].url).toBe('https://api.ng.termii.com/api/sms/send');
    expect(JSON.parse(String(net.calls[0].init.body))).toEqual({
      api_key: 'key',
      to: '2348030000002',
      from: 'Chappi',
      sms: code.text,
      type: 'plain',
      channel: 'dnd',
    });
  });

  it('fails on a refusal or an answer without an id', async () => {
    const termii = (net: ReturnType<typeof network>) =>
      new TermiiSms(
        { apiKey: 'key', senderId: 'Chappi', baseUrl: 'https://t' },
        net.fetchFn,
      );
    await expect(
      termii(
        network({ status: 400, body: { message: 'Insufficient balance' } }),
      ).send(code),
    ).rejects.toThrow(
      'termii answered 400: {"message":"Insufficient balance"}',
    );
    await expect(
      termii(network({ body: { message: 'ok' } })).send(code),
    ).rejects.toThrow('no message_id');
  });
});

describe("Africa's Talking", () => {
  const at = (net: ReturnType<typeof network>) =>
    new AfricasTalkingSms(
      {
        username: 'chappi',
        apiKey: 'k',
        senderId: 'Chappi',
        baseUrl: 'https://api.africastalking.com',
      },
      net.fetchFn,
    );

  it('sends the bulk form with the key in a header and takes Sent', async () => {
    const net = network({
      status: 201,
      body: {
        SMSMessageData: {
          Message: 'Sent to 1/1',
          Recipients: [
            { statusCode: 101, status: 'Success', messageId: 'ATXid_1' },
          ],
        },
      },
    });
    await expect(at(net).send(code)).resolves.toEqual({
      providerRef: 'ATXid_1',
    });
    expect(net.calls[0].url).toBe(
      'https://api.africastalking.com/version1/messaging/bulk',
    );
    expect((net.calls[0].init.headers as Record<string, string>).apiKey).toBe(
      'k',
    );
    expect(
      Object.fromEntries(new URLSearchParams(String(net.calls[0].init.body))),
    ).toEqual({
      username: 'chappi',
      phoneNumber: '+2348030000002',
      message: code.text,
      senderId: 'Chappi',
      bulkSMSMode: '1',
    });
  });

  it('fails when the recipient is refused or the call is', async () => {
    const blacklisted = network({
      status: 201,
      body: {
        SMSMessageData: {
          Recipients: [{ statusCode: 406, status: 'UserInBlacklist' }],
        },
      },
    });
    await expect(at(blacklisted).send(code)).rejects.toThrow('UserInBlacklist');
    await expect(
      at(network({ status: 201, body: {} })).send(code),
    ).rejects.toThrow('no recipient');
    await expect(
      at(network({ status: 401, body: 'bad key' })).send(code),
    ).rejects.toThrow('answered 401');
  });
});

describe('WhatsApp Cloud API', () => {
  const settings = {
    phoneNumberId: '1059',
    accessToken: 'token',
    apiVersion: 'v25.0',
    templates: { sign_in_code: { name: 'chappi_code', language: 'en' } },
  };

  it('sends the approved authentication template with the code in body and button', async () => {
    const net = network({ body: { messages: [{ id: 'wamid.1' }] } });
    await expect(
      new WhatsAppCloud(settings, net.fetchFn).send(code),
    ).resolves.toEqual({ providerRef: 'wamid.1' });
    expect(net.calls[0].url).toBe(
      'https://graph.facebook.com/v25.0/1059/messages',
    );
    expect(
      (net.calls[0].init.headers as Record<string, string>).Authorization,
    ).toBe('Bearer token');
    expect(JSON.parse(String(net.calls[0].init.body))).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '2348030000002',
      type: 'template',
      template: {
        name: 'chappi_code',
        language: { code: 'en' },
        components: [
          { type: 'body', parameters: [{ type: 'text', text: '246810' }] },
          {
            type: 'button',
            sub_type: 'url',
            index: '0',
            parameters: [{ type: 'text', text: '246810' }],
          },
        ],
      },
    });
  });

  it('refuses a message with no approved template, and a refusal or empty answer', async () => {
    const net = network();
    await expect(
      new WhatsAppCloud(settings, net.fetchFn).send({
        ...code,
        template: 'receipt',
      }),
    ).rejects.toThrow('no approved WhatsApp template for receipt');
    expect(net.calls).toHaveLength(0);
    await expect(
      new WhatsAppCloud(
        settings,
        network({ status: 400, body: {} }).fetchFn,
      ).send(code),
    ).rejects.toThrow('400');
    await expect(
      new WhatsAppCloud(
        settings,
        network({ body: { messages: [] } }).fetchFn,
      ).send(code),
    ).rejects.toThrow('no message id');
  });
});

describe('FCM', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const account = {
    project_id: 'chappi-app',
    client_email: 'push@chappi-app.iam.gserviceaccount.com',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };

  it('mints an OAuth token from the service account, then sends to the first device that takes it', async () => {
    const net = network(
      { body: { access_token: 'ya29.token', expires_in: 3600 } },
      { status: 404, body: { error: { status: 'NOT_FOUND' } } },
      { body: { name: 'projects/chappi-app/messages/0:1' } },
      { body: { name: 'projects/chappi-app/messages/0:2' } },
    );
    const fcm = new FcmPush(account, net.fetchFn, () => 1_800_000_000_000);
    await expect(fcm.send(code)).resolves.toEqual({
      providerRef: 'projects/chappi-app/messages/0:1',
    });
    const grant = new URLSearchParams(String(net.calls[0].init.body));
    expect(grant.get('grant_type')).toBe(
      'urn:ietf:params:oauth:grant-type:jwt-bearer',
    );
    const [head, claims, signature] = String(grant.get('assertion')).split('.');
    expect(
      verify(
        'RSA-SHA256',
        Buffer.from(`${head}.${claims}`),
        publicKey,
        Buffer.from(signature, 'base64url'),
      ),
    ).toBe(true);
    expect(
      JSON.parse(Buffer.from(claims, 'base64url').toString()),
    ).toMatchObject({
      iss: account.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      exp: 1_800_000_000 + 3600,
    });
    expect(net.calls[1].url).toBe(
      'https://fcm.googleapis.com/v1/projects/chappi-app/messages:send',
    );
    expect(
      (net.calls[1].init.headers as Record<string, string>).Authorization,
    ).toBe('Bearer ya29.token');
    expect(JSON.parse(String(net.calls[2].init.body)).message).toMatchObject({
      token: 'device-b',
      notification: { title: 'Chappi', body: code.text },
    });
    // The token is reused until it nears its end.
    await fcm.send({ ...code, to: { pushTokens: ['device-b'] } });
    expect(net.calls).toHaveLength(4);
  });

  it('fails with no device, a refused token or every device refusing', async () => {
    await expect(
      new FcmPush(account, network().fetchFn).send({ ...code, to: {} }),
    ).rejects.toThrow('no push token');
    await expect(
      new FcmPush(account, network({ status: 400, body: {} }).fetchFn).send(
        code,
      ),
    ).rejects.toThrow('fcm token');
    await expect(
      new FcmPush(account, network({ body: {} }).fetchFn).send(code),
    ).rejects.toThrow('no access_token');
    const gone = network(
      { body: { access_token: 't' } },
      { status: 404, body: { error: 'UNREGISTERED' } },
      { status: 404, body: { error: 'UNREGISTERED' } },
    );
    await expect(new FcmPush(account, gone.fetchFn).send(code)).rejects.toThrow(
      /fcm answered 404.*; fcm answered 404/,
    );
  });
});

describe('provider chains and startup choice', () => {
  it('try SMS providers in order and name the one that took it', async () => {
    const first = new FakeChannel('sms');
    const second = new FakeChannel('sms');
    first.failWith = 'route closed';
    const chain = new ProviderChain([first, second]);
    expect(chain.provider).toBe('fake-sms+fake-sms');
    await expect(chain.send(code)).resolves.toEqual({
      providerRef: 'fake-sms-1',
      provider: 'fake-sms',
    });
    second.failWith = 'down too';
    await expect(chain.send(code)).rejects.toThrow(
      'fake-sms: route closed; fake-sms: down too',
    );
    expect(() => new ProviderChain([])).toThrow('needs a provider');
    expect(
      () =>
        new ProviderChain([new FakeChannel('sms'), new FakeChannel('push')]),
    ).toThrow('One channel');
  });

  it('build each live provider from its settings, and name what is missing', () => {
    const fcmAccount = Buffer.from(
      JSON.stringify({ project_id: 'p', client_email: 'e', private_key: 'k' }),
    ).toString('base64');
    const env = {
      NODE_ENV: 'production',
      NOTIFY_PUSH_ADAPTER: 'fcm',
      NOTIFY_SMS_ADAPTER: 'termii, africastalking',
      NOTIFY_WHATSAPP_ADAPTER: 'whatsapp_cloud',
      TERMII_API_KEY: 'k',
      TERMII_SENDER_ID: 'Chappi',
      AT_USERNAME: 'u',
      AT_API_KEY: 'k',
      AT_SENDER_ID: 'Chappi',
      WHATSAPP_PHONE_NUMBER_ID: '1',
      WHATSAPP_ACCESS_TOKEN: 't',
      WHATSAPP_CODE_TEMPLATE: 'chappi_code',
      FCM_SERVICE_ACCOUNT: fcmAccount,
    };
    expect(channelAdapters(env).map((a) => a.provider)).toEqual([
      'fcm',
      'termii+africastalking',
      'whatsapp_cloud',
    ]);
    expect(() => channelAdapters({ ...env, AT_SENDER_ID: undefined })).toThrow(
      'AT_SENDER_ID is required',
    );
    expect(() =>
      channelAdapters({ ...env, FCM_SERVICE_ACCOUNT: 'not json' }),
    ).toThrow('base64 encoded');
    expect(() =>
      channelAdapters({ ...env, FCM_SERVICE_ACCOUNT: undefined }),
    ).toThrow('FCM_SERVICE_ACCOUNT is required');
    expect(() =>
      channelAdapters({
        ...env,
        FCM_SERVICE_ACCOUNT: Buffer.from('{}').toString('base64'),
      }),
    ).toThrow('lacks project_id');
    expect(() =>
      channelAdapters({ ...env, NOTIFY_SMS_ADAPTER: 'whatsapp_cloud' }),
    ).toThrow('not a sms provider');
    expect(() =>
      channelAdapters({ ...env, NOTIFY_SMS_ADAPTER: ' , ' }),
    ).toThrow('names no provider');
  });
});
