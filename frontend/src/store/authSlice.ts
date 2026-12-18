import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import { extractErrorMessage } from '../services/apiClient';
import { authApi } from '../services/endpoints';
import { clearTokens, loadTokens, saveTokens } from '../services/tokenStorage';
import { UserProfile } from '../types/models';

interface AuthState {
  user: UserProfile | null;
  bootstrapping: boolean;
  loading: boolean;
  error: string | null;
}

const initialState: AuthState = {
  user: null,
  bootstrapping: true,
  loading: false,
  error: null,
};

export const bootstrapSession = createAsyncThunk('auth/bootstrap', async () => {
  const tokens = await loadTokens();
  if (!tokens?.accessToken) return null;
  try {
    const res = await authApi.me();
    return res.data.data;
  } catch {
    await clearTokens();
    return null;
  }
});

export const login = createAsyncThunk(
  'auth/login',
  async (creds: { phone: string; password: string }, { rejectWithValue }) => {
    try {
      const res = await authApi.login(creds.phone, creds.password);
      const { accessToken, refreshToken, user } = res.data.data;
      await saveTokens({ accessToken, refreshToken });
      return user;
    } catch (err) {
      return rejectWithValue(extractErrorMessage(err));
    }
  },
);

export const logout = createAsyncThunk('auth/logout', async () => {
  try {
    await authApi.logout();
  } catch {
    // ignore network errors during logout
  } finally {
    await clearTokens();
  }
});

const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    forceSignOut(state) {
      state.user = null;
      state.error = null;
    },
    clearAuthError(state) {
      state.error = null;
    },
    setUserProfile(state, action) {
      state.user = action.payload;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(bootstrapSession.pending, (state) => {
        state.bootstrapping = true;
      })
      .addCase(bootstrapSession.fulfilled, (state, action) => {
        state.user = action.payload;
        state.bootstrapping = false;
      })
      .addCase(bootstrapSession.rejected, (state) => {
        state.user = null;
        state.bootstrapping = false;
      })
      .addCase(login.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(login.fulfilled, (state, action) => {
        state.loading = false;
        state.user = action.payload;
      })
      .addCase(login.rejected, (state, action) => {
        state.loading = false;
        state.error = (action.payload as string) ?? 'Login failed';
      })
      .addCase(logout.fulfilled, (state) => {
        state.user = null;
      });
  },
});

export const { forceSignOut, clearAuthError, setUserProfile } = authSlice.actions;
export default authSlice.reducer;
