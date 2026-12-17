import type { PoolClient } from 'pg';

// Where field photos are kept, behind an interface: object storage in production (Nobus), the
// database on staging and in tests.
export interface PhotoStore {
  readonly name: string;
  put(client: PoolClient, photo: { uploadedBy: string; contentType: 'image/jpeg'; data: Buffer }): Promise<{ url: string }>;
}

// Keeps the bytes in field.photos; the URL names the photo, for the apps to show it back.
export class DatabasePhotoStore implements PhotoStore {
  readonly name = 'database';

  constructor(private readonly baseUrl: string) {}

  async put(client: PoolClient, photo: { uploadedBy: string; contentType: 'image/jpeg'; data: Buffer }): Promise<{ url: string }> {
    const made = await client.query<{ id: string }>(
      `INSERT INTO field.photos (uploaded_by, content_type, bytes, data, url) VALUES ($1, $2, $3, $4, '') RETURNING id`,
      [photo.uploadedBy, photo.contentType, photo.data.length, photo.data],
    );
    const url = `${this.baseUrl.replace(/\/+$/, '')}/photos/${made.rows[0].id}.jpg`;
    await client.query('UPDATE field.photos SET url = $2 WHERE id = $1', [made.rows[0].id, url]);
    return { url };
  }
}
