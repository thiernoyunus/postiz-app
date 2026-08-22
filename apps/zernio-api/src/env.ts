export type Env = {
  ZERNIO_API_KEY: string;
  ZERNIO_BASE_URL?: string;
  JWT_SECRET: string;
  AUTH_EMAIL: string;
  AUTH_PASSWORD: string;
  FRONTEND_URL: string;
};

export const SLICE1_USER = {
  id: 'slice1-user',
  email: '',
  name: 'Local Admin',
  orgId: 'slice1-org',
  orgName: 'Local Org',
};

export function zernioBase(env: Env) {
  return (env.ZERNIO_BASE_URL || 'https://zernio.com/api/v1').replace(/\/$/, '');
}
