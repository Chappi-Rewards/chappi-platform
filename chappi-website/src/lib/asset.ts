// Public files resolved against the build's base path, so the site works at a domain root or in a subfolder.
export const asset = (path: string) => `${import.meta.env.BASE_URL}${path.replace(/^\//, '')}`;
