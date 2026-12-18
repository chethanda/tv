import React from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { AppTabBar } from '../components/AppTabBar';
import {
  CollectionsIcon,
  CustomersIcon,
  DashboardIcon,
  UsersIcon,
} from '../components/TabIcons';
import { colors } from '../config/theme';
import { WorkerDashboardScreen } from '../screens/worker/WorkerDashboardScreen';
import { CustomersLocalityScreen } from '../screens/shared/CustomersLocalityScreen';
import { CollectionsScreen } from '../screens/shared/CollectionsScreen';
import { ProfileSettingsScreen } from '../screens/shared/ProfileSettingsScreen';

const Tab = createBottomTabNavigator();

export function WorkerTabs() {
  return (
    <Tab.Navigator
      tabBar={(props) => <AppTabBar {...props} />}
      screenOptions={{
        headerStyle: { backgroundColor: colors.primaryDark },
        headerTintColor: '#FFFFFF',
        headerTitleStyle: { fontWeight: '800', fontSize: 18 },
      }}>
      <Tab.Screen
        name="Dashboard"
        component={WorkerDashboardScreen}
        options={{
          tabBarIcon: ({ color, focused }) => <DashboardIcon color={color} focused={focused} />,
        }}
      />
      <Tab.Screen
        name="Customers"
        component={CustomersLocalityScreen}
        options={{
          tabBarIcon: ({ color, focused }) => <CustomersIcon color={color} focused={focused} />,
        }}
      />
      <Tab.Screen
        name="CollectionHistory"
        component={CollectionsScreen}
        options={{
          title: 'Collection History',
          tabBarLabel: 'History',
          tabBarIcon: ({ color, focused }) => <CollectionsIcon color={color} focused={focused} />,
        }}
      />
      <Tab.Screen
        name="Profile"
        component={ProfileSettingsScreen}
        options={{
          tabBarIcon: ({ color, focused }) => <UsersIcon color={color} focused={focused} />,
        }}
      />
    </Tab.Navigator>
  );
}
