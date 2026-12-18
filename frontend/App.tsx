import React from 'react';
import { StatusBar } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Provider } from 'react-redux';
import { ToastBanner } from './src/components/ToastBanner';
import { RootNavigator } from './src/navigation/RootNavigator';
import { store, useAppSelector } from './src/store/store';

function ThemedStatusBar() {
  const user = useAppSelector((s) => s.auth.user);
  return <StatusBar barStyle={user ? 'light-content' : 'dark-content'} />;
}

function App() {
  return (
    <Provider store={store}>
      <SafeAreaProvider>
        <ThemedStatusBar />
        <RootNavigator />
        <ToastBanner />
      </SafeAreaProvider>
    </Provider>
  );
}

export default App;
