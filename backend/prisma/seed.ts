import argon2 from 'argon2';
import { PrismaClient, UserRole } from '@prisma/client';

const prisma = new PrismaClient();

async function seed() {
  const superAdminPass = await argon2.hash('ADmin@123');

  const superAdmin = await prisma.user.upsert({
    where: { email: 'superadmin@cabletv.com' },
    update: {
      phone: '8618395091',
      passwordHash: superAdminPass,
      isActive: true,
    },
    create: {
      name: 'System Super Admin',
      email: 'superadmin@cabletv.com',
      phone: '8618395091',
      passwordHash: superAdminPass,
      role: UserRole.SUPER_ADMIN,
      isActive: true,
    },
  });

  console.log('Seeded Super Admin:', {
    name: superAdmin.name,
    phone: superAdmin.phone,
    role: superAdmin.role,
  });
}

seed()
  .catch((err) => {
    console.error('Seed error:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
