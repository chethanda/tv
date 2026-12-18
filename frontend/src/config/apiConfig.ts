// Uses localhost with `adb reverse tcp:4000 tcp:4000` so both USB physical devices
// and Android emulators can connect directly to the local backend API on port 4000.
export const API_BASE_URL = 'http://127.0.0.1:4000/api';
