export type TokenPair = {
  access: string;
  refresh: string;
};

export type TokenRefreshResponse = {
  access: string;
};

export type LoginCredentials = {
  username: string;
  password: string;
};

export type ApiErrorBody = {
  detail?: string;
  code?: string;
};
