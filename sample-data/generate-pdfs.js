/**
 * Generates the sample knowledge-base PDFs for two demo organizations.
 *   node sample-data/generate-pdfs.js
 * Output: sample-data/pdfs/<org>/<file>.pdf
 * Content is fictional and written so that rules can be evaluated as structured decisions.
 */
import PDFDocument from 'pdfkit';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const outRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), 'pdfs');

const DOCS = {
  'northbridge-university': {
    'Scholarship_Rules.pdf': {
      title: 'Northbridge University — Scholarship Rules 2026/27',
      pages: [
        [
          ['Section 1: General Provisions', 'These rules govern all scholarships administered by the Northbridge University Financial Aid Office for the 2026/27 academic year. Scholarships are awarded per academic year and apply to tuition fees only unless stated otherwise. All GPA figures refer to the cumulative grade point average on a 4.0 scale as recorded by the Registrar at the time of application. A student may hold at most two scholarships at the same time, and combined awards may never exceed 100% of tuition.'],
          ['Section 2: Merit Scholarship', 'The Merit Scholarship rewards academic excellence. To be eligible for the Merit Scholarship a student must meet ALL of the following conditions: (a) the student must be in the second year of study or above; first-year students are not eligible; (b) the student must have a cumulative GPA of at least 3.5; (c) the student must be enrolled full-time; (d) the student must have no disciplinary action on record.'],
        ],
        [
          ['Section 2.1: Merit Scholarship Award Tiers', 'Merit Scholarship recipients are placed in one of two tiers. Merit Gold: cumulative GPA of 3.8 or higher, awarded a 75% tuition waiver. Merit Silver: cumulative GPA from 3.5 up to but not including 3.8, awarded a 50% tuition waiver.'],
          ['Section 3: Sports Scholarship', 'The Sports Scholarship supports student athletes who represent Northbridge University at state level or above. Eligible students must maintain a minimum cumulative GPA of 2.5 and train with a university team. The Sports Scholarship is worth $3,000 per academic year and is reviewed each semester by the Athletics Department.'],
          ['Section 4: Combining Scholarships', 'Students who already hold a Sports Scholarship are not eligible for the Merit Scholarship unless their cumulative GPA is 3.8 or higher. Students holding a Need-Based Grant may also receive the Merit Scholarship without restriction, subject to the 100% tuition cap in Section 1.'],
        ],
        [
          ['Section 5: Need-Based Grant', 'The Need-Based Grant supports students from lower-income households. To be eligible a student must have an annual family income below $50,000 and a cumulative GPA of at least 2.5. The grant is worth $4,000 per academic year. Students must submit an official family income certificate issued within the last 12 months.'],
          ['Section 6: Application Procedure', 'Step 1: Log in to the Student Portal and open the Scholarships tab. Step 2: Complete the online application form and select the scholarship(s) you are applying for. Step 3: Upload your academic transcript, one recommendation letter from a faculty member, and, for the Need-Based Grant, your family income certificate. Step 4: Submit the application before the deadline of 31 March. The Scholarship Committee announces decisions within 4 weeks of the deadline.'],
        ],
        [
          ['Section 7: Renewal and Revocation', 'Scholarships are renewed annually provided the student maintains a cumulative GPA of at least 3.3 for the Merit Scholarship or 2.5 for other scholarships. Any scholarship is revoked immediately if the student receives a disciplinary action. Students whose scholarship is revoked may reapply after one full academic year.'],
          ['Section 8: Appeals', 'A student may appeal a scholarship decision within 14 days of the decision being announced. Appeals must be submitted in writing to the Dean of Students and must include supporting evidence. The Dean responds within 10 working days and the Dean\'s decision is final.'],
        ],
      ],
    },
    'Student_Handbook.pdf': {
      title: 'Northbridge University — Student Handbook (Extract)',
      pages: [
        [
          ['Academic Calendar', 'The Fall semester begins on 1 September and ends on 20 December. The Spring semester begins on 15 January and ends on 30 May. Mid-semester examinations take place in the eighth week of each semester. Final examinations are held during the last two weeks of each semester.'],
          ['Attendance Requirements', 'Students must attend at least 75% of the scheduled classes in each course to be permitted to sit the final examination. Students with attendance between 65% and 75% may request a waiver from their Head of Department with a valid medical certificate. Students below 65% attendance must repeat the course.'],
        ],
        [
          ['Tuition Fees and Payment', 'Tuition fees are payable in two instalments: the first by 15 August and the second by 10 January. A late payment fee of $50 is charged for each week a payment is overdue. Students with fees overdue by more than 6 weeks cannot register for examinations.'],
          ['Examination Re-sits', 'Students who fail a course may re-sit the final examination once, during the re-sit period in July. A re-sit fee of $120 per course applies. The maximum grade awarded for a re-sit examination is C.'],
        ],
        [
          ['Contacts', 'Financial Aid Office: Room 204, Administration Building, open Monday to Friday from 9:00 to 17:00, email finaid@northbridge.example. Registrar: Room 110, Administration Building, email registrar@northbridge.example. Student Counselling Centre: Library Building, Level 2, open Monday to Saturday from 8:00 to 20:00.'],
        ],
      ],
    },
    'Hostel_Policy.pdf': {
      title: 'Northbridge University — Hostel Accommodation Policy',
      pages: [
        [
          ['Eligibility for Hostel Accommodation', 'Hostel rooms are allocated in the following priority order: (1) first-year students whose home address is more than 40 km from campus; (2) international students; (3) all other students whose home address is more than 40 km from campus. Students living within 40 km of campus are only allocated a room if vacancies remain after 1 August.'],
          ['Room Types and Fees', 'Single room: $1,200 per semester. Shared room (two students): $750 per semester. Fees include electricity, water and Wi-Fi. A refundable security deposit of $200 is payable on check-in.'],
        ],
        [
          ['Hostel Rules', 'Quiet hours are from 22:00 to 07:00 every day. Pets are not allowed in any hostel building. Guests may visit between 10:00 and 21:00 and must sign in at reception; overnight guests are not permitted. Cooking appliances other than kettles are not allowed in rooms.'],
          ['How to Apply for a Hostel Room', 'Apply through the Student Portal under Housing before 15 June. Upload proof of home address. Room offers are emailed by 20 July and must be accepted within 7 days, otherwise the offer lapses.'],
        ],
      ],
    },
  },

  'acme-logistics': {
    'Leave_Policy.pdf': {
      title: 'Acme Logistics — Employee Leave Policy',
      pages: [
        [
          ['1. Annual Leave', 'Full-time employees are entitled to 20 days of paid annual leave per calendar year. Part-time employees receive annual leave on a pro-rata basis according to their contracted hours. Up to 5 unused annual leave days may be carried forward into the next calendar year; any additional unused days are forfeited on 31 December.'],
          ['2. Sick Leave', 'Employees are entitled to 10 days of paid sick leave per calendar year. A medical certificate is required for any absence of more than 2 consecutive days. Unused sick leave cannot be carried forward or paid out.'],
        ],
        [
          ['3. Parental Leave', 'An employee is eligible for paid parental leave if they have completed at least 6 months of continuous service on the expected date of birth or adoption. The primary caregiver receives 16 weeks of fully paid parental leave. The secondary caregiver receives 4 weeks of fully paid parental leave. Employees with less than 6 months of service may take up to 12 weeks of unpaid parental leave.'],
          ['4. Sabbatical Leave', 'Employees may apply for an unpaid sabbatical of up to 3 months. To be eligible an employee must have completed at least 5 years of continuous service, must have a most recent performance rating of 3 or higher on the 5-point scale, and must be a full-time employee. Sabbaticals require written approval from the employee\'s manager.'],
        ],
        [
          ['5. How to Request Leave', 'Step 1: Submit the leave request in the HR Portal under Time Off. Step 2: Annual leave and sabbatical requests must be submitted at least 2 weeks in advance; parental leave requests at least 8 weeks before the expected start date. Step 3: Your manager approves or rejects the request within 3 working days. Step 4: Sick leave is reported to your manager by 10:00 on the first day of absence and recorded in the HR Portal on return.'],
        ],
      ],
    },
    'Remote_Work_Policy.pdf': {
      title: 'Acme Logistics — Remote & Hybrid Work Policy',
      pages: [
        [
          ['1. Hybrid Work Eligibility', 'An employee may work in a hybrid arrangement of up to 3 remote days per week if ALL of the following are true: (a) the employee has completed the 3-month probation period; (b) the employee\'s role is classified as remote-eligible by HR (warehouse and fleet operations roles are not remote-eligible); (c) the employee\'s most recent performance rating is 3 or higher on the 5-point scale.'],
          ['2. Fully Remote Work', 'Fully remote work (more than 3 remote days per week) is only available to employees who meet all hybrid eligibility conditions and have written approval from a Vice President. Fully remote employees must attend the office for at least one team day per quarter.'],
        ],
        [
          ['3. Working From Another Country', 'Employees may work remotely from another country for a maximum of 30 calendar days per year, and only with prior written approval from HR, to manage tax and immigration obligations. Working abroad without approval is a disciplinary matter.'],
          ['4. Equipment and Allowance', 'Eligible remote and hybrid employees receive a one-time home office allowance of $500 for a desk, chair or monitor. Laptops are provided by IT. Receipts must be submitted within 30 days of purchase through the expense system.'],
        ],
      ],
    },
    'Travel_Expense_Policy.pdf': {
      title: 'Acme Logistics — Travel & Expense Policy',
      pages: [
        [
          ['1. Per Diem Allowances', 'Employees travelling on company business receive a daily allowance (per diem) for meals and incidentals: $60 per day for domestic travel and $100 per day for international travel. Per diem is not paid for days on which meals are provided by the company or a client.'],
          ['2. Client Entertainment', 'Meals with clients are reimbursable up to $80 per person, including the employee. Alcohol is never reimbursable. The names of the client attendees and the business purpose must be recorded on the claim.'],
        ],
        [
          ['3. Air Travel Class', 'Economy class is used for all flights shorter than 6 hours. Business class may be booked for flights of 6 hours or longer, but only by employees at Director level or above. All flights must be booked through the corporate travel portal at least 14 days before departure unless the travel is urgent and approved by a manager.'],
          ['4. Submitting Expense Claims', 'Submit expense claims in the expense system within 30 days of the expense. Itemised receipts are required for every expense above $25. Claims submitted more than 30 days after the expense are rejected unless the Finance Director grants an exception. Reimbursements are paid with the next monthly payroll.'],
        ],
      ],
    },
  },
};

function render(file, spec) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 64, info: { Title: spec.title, Author: 'Sample data generator' } });
    const stream = fs.createWriteStream(file);
    doc.pipe(stream);
    spec.pages.forEach((sections, i) => {
      if (i > 0) doc.addPage();
      if (i === 0) doc.font('Helvetica-Bold').fontSize(17).text(spec.title).moveDown(1);
      for (const [heading, body] of sections) {
        doc.font('Helvetica-Bold').fontSize(13).text(heading).moveDown(0.3);
        doc.font('Helvetica').fontSize(11).text(body, { align: 'left', lineGap: 2 }).moveDown(1);
      }
      const bottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc.font('Helvetica').fontSize(8).fillColor('#888').text(`Page ${i + 1} of ${spec.pages.length}`, 64, doc.page.height - 40, { lineBreak: false }).fillColor('#000');
      doc.page.margins.bottom = bottom;
    });
    doc.end();
    stream.on('finish', resolve).on('error', reject);
  });
}

for (const [org, files] of Object.entries(DOCS)) {
  const dir = path.join(outRoot, org);
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, spec] of Object.entries(files)) {
    await render(path.join(dir, name), spec);
    console.log('wrote', path.relative(process.cwd(), path.join(dir, name)));
  }
}
