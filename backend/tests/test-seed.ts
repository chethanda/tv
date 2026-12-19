import argon2 from 'argon2';
import { CustomerStatus, MonthlyBillStatus, PaymentMode, PrismaClient, UserRole } from '@prisma/client';
import { getBillWindowDates } from '../src/modules/billing/billing.service';
import { deduplicateCustomerVcs, normalizeName } from '../src/utils/normalization';

const prisma = new PrismaClient();

export async function seedTestFixtures() {
  const superAdminPass = await argon2.hash('ADmin@123');
  const adminPass = await argon2.hash('Admin@1234');
  const workerPass = await argon2.hash('Worker@1234');

  await prisma.user.upsert({
    where: { email: 'superadmin@cabletv.com' },
    update: { phone: '8618395091', passwordHash: superAdminPass },
    create: {
      name: 'System Super Admin',
      email: 'superadmin@cabletv.com',
      phone: '8618395091',
      passwordHash: superAdminPass,
      role: UserRole.SUPER_ADMIN,
      isActive: true,
    },
  });

  const localityNames = ['ARCH_ROAD', 'RAJAJINAGAR', 'VIJAYANAGAR', 'BASAVANAGUDI'];
  const localities: Record<string, { id: string; name: string }> = {};
  for (const name of localityNames) {
    localities[name] = await prisma.locality.upsert({
      where: { normalizedName: normalizeName(name) },
      update: {},
      create: { name, normalizedName: normalizeName(name), isActive: true },
    });
  }

  const admin1 = await prisma.user.create({
    data: {
      name: 'Admin 1',
      email: 'admin1@cabletv.com',
      phone: '9900000011',
      passwordHash: adminPass,
      role: UserRole.ADMIN,
      isActive: true,
    },
  });

  const admin2 = await prisma.user.create({
    data: {
      name: 'Admin 2',
      email: 'admin2@cabletv.com',
      phone: '9900000012',
      passwordHash: adminPass,
      role: UserRole.ADMIN,
      isActive: true,
    },
  });

  await prisma.adminLocality.createMany({
    data: [
      { adminId: admin1.id, localityId: localities['ARCH_ROAD'].id },
      { adminId: admin1.id, localityId: localities['RAJAJINAGAR'].id },
      { adminId: admin2.id, localityId: localities['VIJAYANAGAR'].id },
      { adminId: admin2.id, localityId: localities['BASAVANAGUDI'].id },
    ],
  });

  const worker1 = await prisma.user.create({
    data: {
      name: 'Worker 1',
      email: 'worker1@cabletv.com',
      phone: '9900000101',
      passwordHash: workerPass,
      role: UserRole.WORKER,
      parentAdminId: admin1.id,
      isActive: true,
    },
  });

  await prisma.workerLocality.createMany({
    data: [
      { workerId: worker1.id, localityId: localities['ARCH_ROAD'].id },
      { workerId: worker1.id, localityId: localities['RAJAJINAGAR'].id },
    ],
  });

  const sampleCustomers = [
    { slNo: '1', userName: 'SHIVU', phNumber: '9845011111', vcNumber1: 'T12345', vcNumber2: 'T12345', networkId: 'NET101', packName: 'KANNADA HD PACK', locality: 'ARCH_ROAD', price: 350 },
    { slNo: '2', userName: 'LAKSHMI DEVI', phNumber: '9845022222', vcNumber1: 'T12346', vcNumber2: 'T12347', networkId: 'NET101', packName: 'FAMILY BASE PACK', locality: 'ARCH_ROAD', price: 250 },
    { slNo: '3', userName: 'VENKATESH MURTHY', phNumber: '9845033333', vcNumber1: 'T22001', vcNumber2: null, networkId: 'NET102', packName: 'SPORTS HD PACK', locality: 'RAJAJINAGAR', price: 450 },
    { slNo: '4', userName: 'ANITHA SHARMA', phNumber: '9845044444', vcNumber1: 'T33001', vcNumber2: null, networkId: 'NET103', packName: 'KANNADA HD PACK', locality: 'VIJAYANAGAR', price: 350 },
  ];

  for (let i = 0; i < sampleCustomers.length; i++) {
    const c = sampleCustomers[i];
    const ownerAdminId = c.locality === 'ARCH_ROAD' || c.locality === 'RAJAJINAGAR' ? admin1.id : admin2.id;
    const created = await prisma.customer.create({
      data: {
        slNo: c.slNo,
        userName: c.userName,
        normalizedName: normalizeName(c.userName),
        phNumber: c.phNumber,
        vcNumber1: c.vcNumber1,
        vcNumber2: c.vcNumber2,
        networkId: c.networkId,
        packName: c.packName,
        localityId: localities[c.locality].id,
        adminId: ownerAdminId,
        price: c.price,
        status: CustomerStatus.ACTIVE,
      },
    });
    const vcs = deduplicateCustomerVcs(c.vcNumber1, c.vcNumber2);
    if (vcs.length > 0) {
      await prisma.customerVcNumber.createMany({
        data: vcs.map((vcNumber) => ({ customerId: created.id, vcNumber })),
      });
    }
    if (i === 0) {
      const pay = await prisma.payment.create({
        data: {
          customerId: created.id,
          amount: 350,
          paymentMode: PaymentMode.CASH,
          collectorId: worker1.id,
          adminId: admin1.id,
          remarks: 'Test full payment',
          idempotencyKey: `test-seed-pay-${created.id}`,
        },
      });
      const { cycleStartDate, dueEndDate } = getBillWindowDates('2026-12');
      const bill = await prisma.customerMonthlyBill.create({
        data: {
          customerId: created.id,
          billingMonth: '2026-12',
          cycleStartDate,
          dueEndDate,
          billedAmount: 350,
          paidAmount: 350,
          status: MonthlyBillStatus.PAID,
        },
      });
      await prisma.paymentAllocation.create({
        data: {
          paymentId: pay.id,
          billId: bill.id,
          allocatedAmount: 350,
        },
      });
    }
  }
}
