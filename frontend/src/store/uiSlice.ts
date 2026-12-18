import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import dayjs from 'dayjs';

export type ToastType = 'success' | 'error' | 'info';

interface UiState {
  toast: { id: number; message: string; type: ToastType } | null;
  dateRange: {
    preset: 'THIS_MONTH' | 'TODAY' | 'LAST_7_DAYS' | 'PREV_MONTH' | 'CUSTOM';
    startDate: string;
    endDate: string;
  };
}

function createDefaultDateRange(): UiState['dateRange'] {
  return {
    preset: 'THIS_MONTH',
    startDate: dayjs().startOf('month').format('YYYY-MM-DD'),
    endDate: dayjs().endOf('month').format('YYYY-MM-DD'),
  };
}

const initialState: UiState = {
  toast: null,
  dateRange: createDefaultDateRange(),
};

const uiSlice = createSlice({
  name: 'ui',
  initialState,
  reducers: {
    showToast(state, action: PayloadAction<{ message: string; type?: ToastType }>) {
      state.toast = {
        id: Date.now(),
        message: action.payload.message,
        type: action.payload.type ?? 'info',
      };
    },
    hideToast(state) {
      state.toast = null;
    },
    setDatePreset(state, action: PayloadAction<UiState['dateRange']['preset']>) {
      const preset = action.payload;
      let start = dayjs().startOf('month');
      let end = dayjs().endOf('month');
      if (preset === 'TODAY') {
        start = dayjs().startOf('day');
        end = dayjs().endOf('day');
      } else if (preset === 'LAST_7_DAYS') {
        start = dayjs().subtract(6, 'day').startOf('day');
        end = dayjs().endOf('day');
      } else if (preset === 'PREV_MONTH') {
        start = dayjs().subtract(1, 'month').startOf('month');
        end = dayjs().subtract(1, 'month').endOf('month');
      }
      state.dateRange = {
        preset,
        startDate: start.format('YYYY-MM-DD'),
        endDate: end.format('YYYY-MM-DD'),
      };
    },
    setCustomDateRange(state, action: PayloadAction<{ startDate: string; endDate: string }>) {
      state.dateRange = {
        preset: 'CUSTOM',
        startDate: action.payload.startDate,
        endDate: action.payload.endDate,
      };
    },
  },
  extraReducers: (builder) => {
    builder.addMatcher(
      (action) =>
        action.type === 'auth/login/fulfilled' ||
        action.type === 'auth/logout/fulfilled' ||
        action.type === 'auth/forceSignOut',
      (state) => {
        state.dateRange = createDefaultDateRange();
      },
    );
  },
});

export const { showToast, hideToast, setDatePreset, setCustomDateRange } = uiSlice.actions;
export default uiSlice.reducer;
