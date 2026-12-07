require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

async function seedDemoLeadsAndAdmissions() {
  console.log('🌱 Seeding 5 realistic dummy leads + admissions + online/offline tours + fee statuses...');

  const [admin, manager, priya, rahul, team] = await Promise.all([
    prisma.user.findUnique({ where: { email: 'adminboarding123@gmail.com' } }),
    prisma.user.findUnique({ where: { email: 'managerborading123@gmail.com' } }),
    prisma.user.findUnique({ where: { email: 'priya@boardingedu.com' } }),
    prisma.user.findUnique({ where: { email: 'rahul@boardingedu.com' } }),
    prisma.team.findUnique({ where: { teamCode: 'TEAM-UK-01' } }),
  ]);

  if (!admin || !manager || !priya || !rahul) {
    throw new Error('Core staff users missing — run prisma:seed first.');
  }

  const schools = await prisma.school.findMany({
    where: { schoolCode: { in: ['SC001', 'SC002', 'SC003', 'SC005', 'SC006'] }, deletedAt: null },
  });
  const byCode = new Map(schools.map((s) => [s.schoolCode, s]));
  const fallbackSchools = await prisma.school.findMany({
    where: { deletedAt: null },
    orderBy: { rank: 'asc' },
    take: 6,
  });
  const pickSchool = (code, idx) => byCode.get(code) || fallbackSchools[idx] || fallbackSchools[0];

  const now = new Date();
  const daysAgo = (d) => new Date(now.getTime() - d * 86_400_000);
  const daysAhead = (d) => new Date(now.getTime() + d * 86_400_000);

  const demoRecords = [
    {
      leadNumber: 'LD000001',
      studentName: 'Aarav Sharma',
      studentGender: 'male',
      currentGrade: 'Class 6',
      applyingForGrade: 'Class 7',
      classGrade: 7,
      parentName: 'Rajeshwar Sharma',
      fatherName: 'Rajeshwar Sharma',
      motherName: 'Meenakshi Sharma',
      parentPhone: '+919811100001',
      whatsappNumber: '+919811100001',
      parentEmail: 'rajeshwar.sharma@example.com',
      city: 'New Delhi',
      preferredLocation: 'Dehradun',
      preferredBoard: 'CBSE',
      annualBudget: '₹10L - ₹14L',
      budgetMin: 1000000,
      budgetMax: 1400000,
      leadSource: 'whatsapp',
      status: 'admission_done',
      verificationStatus: 'APPROVED',
      priority: 'HIGH',
      score: 94,
      counsellor: priya,
      school: pickSchool('SC001', 0),
      notes: 'ONLINE Zoom Visit Completed | FULL FEES PAID (₹12,00,000 Paid via NEFT/RTGS) | Admission Confirmed',
      tour: {
        tourType: 'ONLINE_ZOOM',
        scheduledAt: daysAgo(6),
        zoomMeetingUrl: 'https://zoom.us/j/98451234001',
        status: 'COMPLETED',
        postTourFeedback: 'Parent loved the virtual campus walkthrough & hostel facilities. Ready to confirm admission.',
        proceedAdmission: true,
      },
      admission: {
        admissionNumber: 'AP001',
        receiptNumber: 'RCP-2026-001',
        stage: 'admission_done',
        status: 'admission_done',
        subStage: 'C_formalities_done',
        feeAgreed: 1200000,
        proofDocument: 'UTR-HDFC20260001_VERIFIED',
        visitDate: daysAgo(6),
        selectedDate: daysAgo(4),
        admissionDate: daysAgo(2),
        commissionGenerated: true,
        installments: [
          {
            installmentNumber: 1,
            title: '1st Installment (Seat Confirmation & Admission Fee)',
            percentage: 50,
            amount: 600000,
            dueDate: daysAgo(3),
            status: 'PAID',
            paidAt: daysAgo(3),
            utrNumber: 'UTR-HDFC-261201A',
            paymentMode: 'RTGS',
            notes: 'Paid in full after Online Zoom tour',
          },
          {
            installmentNumber: 2,
            title: '2nd Installment (Annual Tuition & Boarding Fee)',
            percentage: 50,
            amount: 600000,
            dueDate: daysAgo(1),
            status: 'PAID',
            paidAt: daysAgo(1),
            utrNumber: 'UTR-HDFC-261202B',
            paymentMode: 'NEFT',
            notes: 'Full annual fee cleared — 100% PAID',
          },
        ],
        commission: {
          commissionCode: 'CM001',
          status: 'received',
          receivedOn: daysAgo(1),
          paymentReference: 'SCH-PAY-2026-001',
          paymentMode: 'NEFT',
        },
      },
    },
    {
      leadNumber: 'LD000002',
      studentName: 'Ananya Verma',
      studentGender: 'female',
      currentGrade: 'Class 7',
      applyingForGrade: 'Class 8',
      classGrade: 8,
      parentName: 'Dr. Sanjay Verma',
      fatherName: 'Dr. Sanjay Verma',
      motherName: 'Kavita Verma',
      parentPhone: '+919811100002',
      whatsappNumber: '+919811100002',
      parentEmail: 'sanjay.verma@example.com',
      city: 'Lucknow',
      preferredLocation: 'Dehradun',
      preferredBoard: 'ICSE',
      annualBudget: '₹8L - ₹10L',
      budgetMin: 800000,
      budgetMax: 1000000,
      leadSource: 'website',
      status: 'admission_done',
      verificationStatus: 'APPROVED',
      priority: 'HIGH',
      score: 88,
      counsellor: rahul,
      school: pickSchool('SC002', 1),
      notes: 'OFFLINE Campus Visit Completed | PARTIAL FEES PAID (₹3.6L Paid, ₹5.4L Pending in 2 Installments)',
      tour: {
        tourType: 'VISIT_PHYSICAL',
        scheduledAt: daysAgo(5),
        zoomMeetingUrl: 'Campus Gate, Dehradun (Physical Visit)',
        status: 'COMPLETED',
        postTourFeedback: 'Family visited campus in person, met Principal, highly satisfied with girls hostel safety.',
        proceedAdmission: true,
      },
      admission: {
        admissionNumber: 'AP002',
        receiptNumber: 'RCP-2026-002',
        stage: 'admission_done',
        status: 'admission_done',
        subStage: 'C_formalities_done',
        feeAgreed: 900000,
        proofDocument: 'UTR-ICIC20260002_PARTIAL',
        visitDate: daysAgo(5),
        selectedDate: daysAgo(3),
        admissionDate: daysAgo(2),
        commissionGenerated: true,
        installments: [
          {
            installmentNumber: 1,
            title: '1st Installment (Booking & Registration)',
            percentage: 40,
            amount: 360000,
            dueDate: daysAgo(2),
            status: 'PAID',
            paidAt: daysAgo(2),
            utrNumber: 'UTR-ICIC-261203A',
            paymentMode: 'UPI/RTGS',
            notes: '1st installment received during campus visit',
          },
          {
            installmentNumber: 2,
            title: '2nd Installment (Term 1 Hostel & Tuition)',
            percentage: 30,
            amount: 270000,
            dueDate: daysAhead(12),
            status: 'PENDING',
            notes: 'Due before joining date',
          },
          {
            installmentNumber: 3,
            title: '3rd Installment (Term 2 Final Balance)',
            percentage: 30,
            amount: 270000,
            dueDate: daysAhead(45),
            status: 'PENDING',
            notes: 'Scheduled for next term',
          },
        ],
        commission: {
          commissionCode: 'CM002',
          status: 'pending',
        },
      },
    },
    {
      leadNumber: 'LD000003',
      studentName: 'Rohan Patel',
      studentGender: 'male',
      currentGrade: 'Class 5',
      applyingForGrade: 'Class 6',
      classGrade: 6,
      parentName: 'Hitesh Patel',
      fatherName: 'Hitesh Patel',
      motherName: 'Nisha Patel',
      parentPhone: '+919811100003',
      whatsappNumber: '+919811100003',
      parentEmail: 'hitesh.patel@example.com',
      city: 'Ahmedabad',
      preferredLocation: 'Nainital',
      preferredBoard: 'ICSE',
      annualBudget: '₹6L - ₹8L',
      budgetMin: 600000,
      budgetMax: 800000,
      leadSource: 'call',
      status: 'selected',
      verificationStatus: 'APPROVED',
      priority: 'HIGH',
      score: 81,
      counsellor: priya,
      school: pickSchool('SC005', 2),
      notes: 'ONLINE Zoom Visit Completed | FEES NOT PAID YET (₹6,50,000 Unpaid — Follow-up Required)',
      tour: {
        tourType: 'ONLINE_ZOOM',
        scheduledAt: daysAgo(3),
        zoomMeetingUrl: 'https://zoom.us/j/98451234003',
        status: 'COMPLETED',
        postTourFeedback: 'Completed Online Zoom counselling & school interaction. Student selected; parent yet to pay booking fee.',
        proceedAdmission: true,
      },
      admission: {
        admissionNumber: 'AP003',
        receiptNumber: 'RCP-2026-003',
        stage: 'selected',
        status: 'selected',
        subStage: 'B_only_registration',
        feeAgreed: 650000,
        proofDocument: 'pending_proof',
        visitDate: daysAgo(3),
        selectedDate: daysAgo(1),
        commissionGenerated: false,
        installments: [
          {
            installmentNumber: 1,
            title: '1st Installment (Admission Booking Fee)',
            percentage: 50,
            amount: 325000,
            dueDate: daysAgo(1),
            status: 'OVERDUE',
            notes: 'Fees NOT paid yet — payment link sent on WhatsApp',
          },
          {
            installmentNumber: 2,
            title: '2nd Installment (Remaining Annual Fee)',
            percentage: 50,
            amount: 325000,
            dueDate: daysAhead(25),
            status: 'PENDING',
            notes: 'Unpaid',
          },
        ],
      },
    },
    {
      leadNumber: 'LD000004',
      studentName: 'Diya Nair',
      studentGender: 'female',
      currentGrade: 'Class 8',
      applyingForGrade: 'Class 9',
      classGrade: 9,
      parentName: 'Suresh Nair',
      fatherName: 'Suresh Nair',
      motherName: 'Lakshmi Nair',
      parentPhone: '+919811100004',
      whatsappNumber: '+919811100004',
      parentEmail: 'suresh.nair@example.com',
      city: 'Bengaluru',
      preferredLocation: 'Mussoorie',
      preferredBoard: 'IB',
      annualBudget: '₹15L - ₹20L',
      budgetMin: 1500000,
      budgetMax: 2000000,
      leadSource: 'referral',
      status: 'admission_done',
      verificationStatus: 'APPROVED',
      priority: 'HIGH',
      score: 96,
      counsellor: rahul,
      school: pickSchool('SC003', 3),
      notes: 'OFFLINE Campus Visit Completed | FULL FEES PAID (₹16,50,000 Paid via RTGS) | Commission Paid Out',
      tour: {
        tourType: 'VISIT_PHYSICAL',
        scheduledAt: daysAgo(8),
        zoomMeetingUrl: 'Mussoorie Campus Physical Tour',
        status: 'COMPLETED',
        postTourFeedback: 'Parents flew in for physical Mussoorie campus visit. Immediate seat confirmation & full fee payment.',
        proceedAdmission: true,
      },
      admission: {
        admissionNumber: 'AP004',
        receiptNumber: 'RCP-2026-004',
        stage: 'admission_done',
        status: 'admission_done',
        subStage: 'C_formalities_done',
        feeAgreed: 1650000,
        proofDocument: 'UTR-SBI20260004_FULLPAID',
        visitDate: daysAgo(8),
        selectedDate: daysAgo(6),
        admissionDate: daysAgo(4),
        commissionGenerated: true,
        installments: [
          {
            installmentNumber: 1,
            title: 'Full Annual Boarding & IB Tuition Fee (100%)',
            percentage: 100,
            amount: 1650000,
            dueDate: daysAgo(4),
            status: 'PAID',
            paidAt: daysAgo(4),
            utrNumber: 'UTR-SBIN-261204F',
            paymentMode: 'RTGS',
            notes: '100% Full Fee Paid in single tranche after Offline Campus Visit',
          },
        ],
        commission: {
          commissionCode: 'CM004',
          status: 'paid_out',
          receivedOn: daysAgo(3),
          paidOn: daysAgo(1),
          paidAt: daysAgo(1),
          paymentReference: 'PAYOUT-2026-004',
          paymentMode: 'IMPS',
        },
      },
    },
    {
      leadNumber: 'LD000005',
      studentName: 'Kabir Singhania',
      studentGender: 'male',
      currentGrade: 'Class 4',
      applyingForGrade: 'Class 5',
      classGrade: 5,
      parentName: 'Vikram Singhania',
      fatherName: 'Vikram Singhania',
      motherName: 'Pooja Singhania',
      parentPhone: '+919811100005',
      whatsappNumber: '+919811100005',
      parentEmail: 'vikram.singhania@example.com',
      city: 'Jaipur',
      preferredLocation: 'Dehradun',
      preferredBoard: 'CBSE',
      annualBudget: '₹5L - ₹7L',
      budgetMin: 500000,
      budgetMax: 700000,
      leadSource: 'whatsapp',
      status: 'visit_registration',
      verificationStatus: 'PENDING_VERIFICATION',
      priority: 'MEDIUM',
      score: 76,
      counsellor: priya,
      school: pickSchool('SC006', 4),
      notes: 'OFFLINE Campus Visit Scheduled (Tomorrow 11:30 AM) | FEES NOT PAID YET (₹5,80,000 Pending)',
      tour: {
        tourType: 'VISIT_PHYSICAL',
        scheduledAt: daysAhead(1),
        zoomMeetingUrl: 'SelaQui Campus Gate, Chakrata Road, Dehradun',
        status: 'SCHEDULED',
        postTourFeedback: null,
        proceedAdmission: null,
      },
      admission: {
        admissionNumber: 'AP005',
        receiptNumber: 'RCP-2026-005',
        stage: 'visit_registration',
        status: 'visit_registration',
        subStage: 'A_waiting',
        feeAgreed: 580000,
        proofDocument: 'pending_proof',
        visitDate: daysAhead(1),
        commissionGenerated: false,
        installments: [
          {
            installmentNumber: 1,
            title: '1st Installment (Admission & Hostel Booking)',
            percentage: 50,
            amount: 290000,
            dueDate: daysAhead(7),
            status: 'PENDING',
            notes: 'Unpaid — will pay after tomorrow offline campus visit',
          },
          {
            installmentNumber: 2,
            title: '2nd Installment (Tuition & Annual Balance)',
            percentage: 50,
            amount: 290000,
            dueDate: daysAhead(35),
            status: 'PENDING',
            notes: 'Unpaid',
          },
        ],
      },
    },
  ];

  for (const item of demoRecords) {
    const sch = item.school;
    const lead = await prisma.lead.upsert({
      where: { leadNumber: item.leadNumber },
      update: {
        studentName: item.studentName,
        parentName: item.parentName,
        parentPhone: item.parentPhone,
        whatsappNumber: item.whatsappNumber,
        parentEmail: item.parentEmail,
        city: item.city,
        preferredLocation: item.preferredLocation,
        preferredBoard: item.preferredBoard,
        annualBudget: item.annualBudget,
        budgetMin: item.budgetMin,
        budgetMax: item.budgetMax,
        preferredSchoolId: sch.id,
        status: item.status,
        verificationStatus: item.verificationStatus,
        priority: item.priority,
        score: item.score,
        notes: item.notes,
        assignedCounsellorId: item.counsellor.id,
        assignedManagerId: manager.id,
        createdById: item.counsellor.id,
        teamId: team?.id || null,
        dpdpConsent: true,
        dpdpConsentAt: daysAgo(7),
        nextFollowUpDate: daysAhead(2),
        deletedAt: null,
      },
      create: {
        leadNumber: item.leadNumber,
        academicYear: '2026-27',
        admissionSession: '2026-27',
        studentName: item.studentName,
        studentGender: item.studentGender,
        currentGrade: item.currentGrade,
        applyingForGrade: item.applyingForGrade,
        classGrade: item.classGrade,
        parentName: item.parentName,
        fatherName: item.fatherName,
        motherName: item.motherName,
        parentPhone: item.parentPhone,
        whatsappNumber: item.whatsappNumber,
        parentEmail: item.parentEmail,
        city: item.city,
        preferredLocation: item.preferredLocation,
        boardingPreference: 'boarding',
        annualBudget: item.annualBudget,
        budgetMin: item.budgetMin,
        budgetMax: item.budgetMax,
        preferredBoard: item.preferredBoard,
        leadSource: item.leadSource,
        preferredSchoolId: sch.id,
        status: item.status,
        verificationStatus: item.verificationStatus,
        priority: item.priority,
        score: item.score,
        dpdpConsent: true,
        dpdpConsentAt: daysAgo(7),
        notes: item.notes,
        isGenuine: true,
        waSentCount: 2,
        lastWaAt: daysAgo(1),
        callAttempts: 2,
        lastCallOutcome: 'Connected - Interested',
        createdById: item.counsellor.id,
        assignedCounsellorId: item.counsellor.id,
        assignedManagerId: manager.id,
        teamId: team?.id || null,
        nextFollowUpDate: daysAhead(2),
      },
    });

    // Shortlist
    await prisma.shortlist.upsert({
      where: { leadId_schoolId: { leadId: lead.id, schoolId: sch.id } },
      update: { priorityOrder: 1, matchScore: item.score, status: 'shortlisted', deletedAt: null },
      create: {
        leadId: lead.id,
        schoolId: sch.id,
        priorityOrder: 1,
        matchScore: item.score,
        addedById: item.counsellor.id,
        status: 'shortlisted',
      },
    });

    // SchoolTour (Online Zoom vs Offline Physical Visit)
    const existingTour = await prisma.schoolTour.findFirst({
      where: { leadId: lead.id, schoolId: sch.id },
    });
    if (existingTour) {
      await prisma.schoolTour.update({
        where: { id: existingTour.id },
        data: {
          schoolName: sch.name,
          tourType: item.tour.tourType,
          scheduledAt: item.tour.scheduledAt,
          zoomMeetingUrl: item.tour.zoomMeetingUrl,
          status: item.tour.status,
          postTourFeedback: item.tour.postTourFeedback,
          proceedAdmission: item.tour.proceedAdmission,
        },
      });
    } else {
      await prisma.schoolTour.create({
        data: {
          leadId: lead.id,
          schoolId: sch.id,
          schoolName: sch.name,
          tourType: item.tour.tourType,
          scheduledAt: item.tour.scheduledAt,
          zoomMeetingUrl: item.tour.zoomMeetingUrl,
          status: item.tour.status,
          postTourFeedback: item.tour.postTourFeedback,
          proceedAdmission: item.tour.proceedAdmission,
        },
      });
    }

    // Admission
    const adm = await prisma.admission.upsert({
      where: { admissionNumber: item.admission.admissionNumber },
      update: {
        leadId: lead.id,
        schoolId: sch.id,
        counsellorId: item.counsellor.id,
        managerId: manager.id,
        teamId: team?.id || null,
        studentName: item.studentName,
        parentName: item.parentName,
        schoolName: sch.name,
        admissionClass: item.applyingForGrade,
        academicYear: '2026-27',
        feeAgreed: item.admission.feeAgreed,
        proofDocument: item.admission.proofDocument,
        stage: item.admission.stage,
        status: item.admission.status,
        subStage: item.admission.subStage,
        visitDate: item.admission.visitDate || null,
        selectedDate: item.admission.selectedDate || null,
        admissionDate: item.admission.admissionDate || null,
        commissionGenerated: item.admission.commissionGenerated,
        deletedAt: null,
      },
      create: {
        admissionNumber: item.admission.admissionNumber,
        receiptNumber: item.admission.receiptNumber,
        leadId: lead.id,
        schoolId: sch.id,
        counsellorId: item.counsellor.id,
        managerId: manager.id,
        teamId: team?.id || null,
        studentName: item.studentName,
        parentName: item.parentName,
        schoolName: sch.name,
        admissionClass: item.applyingForGrade,
        academicYear: '2026-27',
        feeAgreed: item.admission.feeAgreed,
        proofDocument: item.admission.proofDocument,
        stage: item.admission.stage,
        status: item.admission.status,
        subStage: item.admission.subStage,
        visitDate: item.admission.visitDate || null,
        selectedDate: item.admission.selectedDate || null,
        admissionDate: item.admission.admissionDate || null,
        commissionGenerated: item.admission.commissionGenerated,
      },
    });

    // Replace installments cleanly for idempotency
    await prisma.admissionInstallment.deleteMany({ where: { admissionId: adm.id } });
    await prisma.admissionInstallment.createMany({
      data: item.admission.installments.map((inst) => ({
        admissionId: adm.id,
        ...inst,
      })),
    });

    // Commission (for confirmed admissions)
    if (item.admission.commission) {
      const comm = item.admission.commission;
      const totalAmt = sch.defaultCommission || 45000;
      const jrAmt = sch.jrCommission || 7500;
      const srAmt = sch.srCommission || 10000;
      const net = Math.max(0, totalAmt - jrAmt - srAmt);
      await prisma.commission.upsert({
        where: { commissionCode: comm.commissionCode },
        update: {
          admissionId: adm.id,
          leadId: lead.id,
          schoolId: sch.id,
          schoolName: sch.name,
          studentName: item.studentName,
          parentName: item.parentName,
          beneficiaryId: item.counsellor.id,
          beneficiaryName: item.counsellor.fullName,
          beneficiaryRole: 'COUNSELLOR',
          teamId: team?.id || null,
          originalAmount: totalAmt,
          amount: totalAmt,
          jrAmount: jrAmt,
          jrName: item.counsellor.fullName,
          srAmount: srAmt,
          srName: manager.fullName,
          netProfit: net,
          status: comm.status,
          receivedOn: comm.receivedOn || null,
          paidOn: comm.paidOn || null,
          paidAt: comm.paidAt || null,
          paymentReference: comm.paymentReference || null,
          paymentMode: comm.paymentMode || null,
          deletedAt: null,
        },
        create: {
          commissionCode: comm.commissionCode,
          admissionId: adm.id,
          leadId: lead.id,
          schoolId: sch.id,
          schoolName: sch.name,
          studentName: item.studentName,
          parentName: item.parentName,
          beneficiaryId: item.counsellor.id,
          beneficiaryName: item.counsellor.fullName,
          beneficiaryRole: 'COUNSELLOR',
          teamId: team?.id || null,
          originalAmount: totalAmt,
          amount: totalAmt,
          jrAmount: jrAmt,
          jrName: item.counsellor.fullName,
          srAmount: srAmt,
          srName: manager.fullName,
          netProfit: net,
          status: comm.status,
          receivedOn: comm.receivedOn || null,
          paidOn: comm.paidOn || null,
          paidAt: comm.paidAt || null,
          paymentReference: comm.paymentReference || null,
          paymentMode: comm.paymentMode || null,
        },
      });
    }

    // Remark
    const remarkCount = await prisma.leadRemark.count({ where: { leadId: lead.id } });
    if (remarkCount === 0) {
      await prisma.leadRemark.create({
        data: {
          leadId: lead.id,
          userId: item.counsellor.id,
          userName: item.counsellor.fullName,
          userRole: 'COUNSELLOR',
          content: item.notes,
        },
      });
    }

    console.log(`   ✅ ${item.leadNumber} (${item.studentName}) → ${sch.name} | ${item.tour.tourType} (${item.tour.status})`);
  }

  // Advance sequences safely past 5 so new leads/admissions/commissions never collide
  await prisma.$executeRawUnsafe(`SELECT setval('seq_lead_id', GREATEST((SELECT COALESCE(last_value, 1) FROM seq_lead_id), 10), true);`).catch(() => {});
  await prisma.$executeRawUnsafe(`SELECT setval('seq_app_id', GREATEST((SELECT COALESCE(last_value, 1) FROM seq_app_id), 10), true);`).catch(() => {});
  await prisma.$executeRawUnsafe(`SELECT setval('seq_commission_id', GREATEST((SELECT COALESCE(last_value, 1) FROM seq_commission_id), 10), true);`).catch(() => {});

  const [leadCount, admCount, tourCount, instCount, commCount] = await Promise.all([
    prisma.lead.count({ where: { deletedAt: null } }),
    prisma.admission.count({ where: { deletedAt: null } }),
    prisma.schoolTour.count(),
    prisma.admissionInstallment.count(),
    prisma.commission.count({ where: { deletedAt: null } }),
  ]);
  console.log('🎉 Demo seed summary:', { leadCount, admCount, tourCount, instCount, commCount });
}

seedDemoLeadsAndAdmissions()
  .catch((err) => {
    console.error('❌ Demo seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
