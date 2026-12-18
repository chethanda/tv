import React from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { AppTabBar } from '../components/AppTabBar';
import {
  CollectionsIcon,
  CustomersIcon,
  DashboardIcon,
  MoreIcon,
  UsersIcon,
} from '../components/TabIcons';
import { colors } from '../config/theme';
import { AdminDashboardScreen } from '../screens/admin/AdminDashboardScreen';
import { AdminMoreHubScreen } from '../screens/admin/AdminMoreHubScreen';
import { WorkersScreen } from '../screens/admin/WorkersScreen';
import { CustomersLocalityScreen } from '../screens/shared/CustomersLocalityScreen';
import { CollectionsScreen } from '../screens/shared/CollectionsScreen';

const Tab = createBottomTabNavigator();

export function AdminTabs() {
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
        component={AdminDashboardScreen}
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
        name="Workers"
        component={WorkersScreen}
        options={{
          tabBarIcon: ({ color, focused }) => <UsersIcon color={color} focused={focused} />,
        }}
      />
      <Tab.Screen
        name="Collections"
        component={CollectionsScreen}
        options={{
          tabBarIcon: ({ color, focused }) => <CollectionsIcon color={color} focused={focused} />,
        }}
      />
      <Tab.Screen
        name="More"
        component={AdminMoreHubScreen}
        options={{
          tabBarIcon: ({ color, focused }) => <MoreIcon color={color} focused={focused} />,
        }}
      />
    </Tab.Navigator>
  );
}
