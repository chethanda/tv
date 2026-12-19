import React, { useEffect } from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { LoadingView } from '../components/StateViews';
import { colors } from '../config/theme';
import { setUnauthorizedHandler } from '../services/apiClient';
import { bootstrapSession, forceSignOut } from '../store/authSlice';
import { useAppDispatch, useAppSelector } from '../store/store';
import { LoginScreen } from '../screens/auth/LoginScreen';
import { CustomerListScreen } from '../screens/shared/CustomerListScreen';
import { CustomerDetailScreen } from '../screens/shared/CustomerDetailScreen';
import { CustomerEditScreen } from '../screens/shared/CustomerEditScreen';
import { CustomerAuditScreen } from '../screens/shared/CustomerAuditScreen';
import { CollectPaymentScreen } from '../screens/shared/CollectPaymentScreen';
import { CollectionsScreen } from '../screens/shared/CollectionsScreen';
import { WorkerHandoversScreen } from '../screens/shared/WorkerHandoversScreen';
import { ReportsScreen } from '../screens/shared/ReportsScreen';
import { ProfileSettingsScreen } from '../screens/shared/ProfileSettingsScreen';
import { LocalitiesScreen } from '../screens/superAdmin/LocalitiesScreen';
import { ExcelUploadScreen } from '../screens/superAdmin/ExcelUploadScreen';
import { AuditLogsScreen } from '../screens/superAdmin/AuditLogsScreen';
import { SuperAdminTabs } from './SuperAdminNavigator';
import { AdminTabs } from './AdminNavigator';
import { WorkerTabs } from './WorkerNavigator';

const Stack = createNativeStackNavigator();

export function RootNavigator() {
  const dispatch = useAppDispatch();
  const { user, bootstrapping } = useAppSelector((s) => s.auth);

  useEffect(() => {
    setUnauthorizedHandler(() => dispatch(forceSignOut()));
    dispatch(bootstrapSession());
  }, [dispatch]);

  if (bootstrapping) {
    return <LoadingView message="Restoring secure session..." />;
  }

  return (
    <NavigationContainer>
      <Stack.Navigator
        screenOptions={{
          headerStyle: { backgroundColor: colors.primaryDark },
          headerTintColor: '#FFFFFF',
          headerTitleStyle: { fontWeight: '800', fontSize: 18 },
        }}>
        {!user ? (
          <Stack.Screen
            name="Login"
            component={LoginScreen}
            options={{ headerShown: false }}
          />
        ) : (
          <>
            {user.role === 'SUPER_ADMIN' ? (
              <Stack.Screen
                name="Main"
                component={SuperAdminTabs}
                options={{ headerShown: false }}
              />
            ) : user.role === 'ADMIN' ? (
              <Stack.Screen
                name="Main"
                component={AdminTabs}
                options={{ headerShown: false }}
              />
            ) : (
              <Stack.Screen
                name="Main"
                component={WorkerTabs}
                options={{ headerShown: false }}
              />
            )}
            <Stack.Screen
              name="CustomerList"
              component={CustomerListScreen}
              options={({ route }: any) => ({
                title: route.params?.localityName ?? 'Customers',
              })}
            />
            <Stack.Screen
              name="CustomerDetail"
              component={CustomerDetailScreen}
              options={{ title: 'Customer Details' }}
            />
            <Stack.Screen
              name="CustomerEdit"
              component={CustomerEditScreen}
              options={({ route }: any) => ({
                title: route.params?.mode === 'create' ? 'New Customer' : 'Edit Customer',
              })}
            />
            <Stack.Screen
              name="CustomerAudit"
              component={CustomerAuditScreen}
              options={{ title: 'Customer Audit History' }}
            />
            <Stack.Screen
              name="CollectPayment"
              component={CollectPaymentScreen}
              options={{ title: 'Collect Payment' }}
            />
            <Stack.Screen
              name="Collections"
              component={CollectionsScreen}
              options={{ title: 'Collections' }}
            />
            <Stack.Screen
              name="Handovers"
              component={WorkerHandoversScreen}
              options={{ title: 'Worker Handovers' }}
            />
            <Stack.Screen
              name="Reports"
              component={ReportsScreen}
              options={{ title: 'Reports & Exports' }}
            />
            <Stack.Screen
              name="Localities"
              component={LocalitiesScreen}
              options={{ title: 'Localities' }}
            />
            <Stack.Screen
              name="ExcelUpload"
              component={ExcelUploadScreen}
              options={{ title: 'Excel Upload' }}
            />
            <Stack.Screen
              name="Settings"
              component={ProfileSettingsScreen}
              options={{ title: 'Settings & Profile' }}
            />
            <Stack.Screen
              name="AuditLogs"
              component={AuditLogsScreen}
              options={{ title: 'System Audit Logs' }}
            />
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}
