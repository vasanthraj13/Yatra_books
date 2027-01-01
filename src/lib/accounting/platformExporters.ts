import type {
  AccountingEntriesBundle,
  BookingRecord,
  TargetPlatform,
} from '../../types/domain';
import {
  buildFinbookCsv,
  escapeCsvCell,
  getPlainStatusLabel,
  getStateName,
  roundPaise,
} from '../calculations/gstCalculator';
import { buildFinbookJournal, buildFinbookJournalCsv } from './finbookMapper';
import { calculateFlexibleTaxBreakdown } from '../accountingEngine';

export type ExportFormat = 'csv' | 'json' | 'xml';

export interface PlatformExportOptions {
  platform: TargetPlatform;
  format?: ExportFormat;
  includeDuplicates?: boolean;
  resolveJournal?: (booking: BookingRecord) => AccountingEntriesBundle;
}

export interface PlatformExportResult {
  platform: TargetPlatform;
  format: ExportFormat;
  mimeType: string;
  fileName: string;
  content: string;
  recordCount: number;
}

export const TARGET_PLATFORM_LABELS: Record<TargetPlatform, string> = {
  Finbook: 'Finbook',
  TallyPrime: 'TallyPrime',
  ZohoBooks: 'Zoho Books',
  ZohoExpense: 'Zoho Expense',
  QuickBooks: 'QuickBooks Online',
  Vyapar: 'Vyapar',
  MargERP: 'Marg ERP',
  Busy: 'Busy',
  Bizom: 'Bizom',
  myBillBook: 'myBillBook',
  Refrens: 'Refrens',
  Trams: 'Trams Back Office / TBO',
  TRAACS: 'TRAACS (Nucore)',
};

export function escapeXml(value: string | number | null | undefined): string {
  const cleaned = String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  return cleaned
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function defaultJournalResolver(booking: BookingRecord): AccountingEntriesBundle {
  if (booking.accounting_entries) return booking.accounting_entries;
  const tb =
    booking.tax_breakdown ??
    calculateFlexibleTaxBreakdown({
      basicFare: booking.basicFare,
      taxesTotal: booking.taxesTotal,
      discount: booking.discount,
      commission: booking.commission,
      serviceFee: booking.taxableServiceFee,
      agencyStateCode: '27',
      placeOfSupplyStateCode: booking.placeOfSupplyStateCode || '27',
      extractedTaxAmount: booking.extractedGstAmount,
      documentType: booking.documentType,
      currency: booking.currency ?? 'INR',
      taxRate: booking.gstRate || 18,
    });
  return buildFinbookJournal({
    reference: booking.documentNumber,
    postingDate: booking.issueDate || booking.date,
    supplierName: booking.supplierName,
    passengerName: booking.customerName || booking.passengerName,
    documentType: booking.documentType,
    taxBreakdown: tb,
    supplierAmendmentFee: booking.portalDetails?.supplierAmendmentFee,
    resellerAmendmentFee: booking.portalDetails?.resellerAmendmentFee,
  });
}

function toCsvTable(headers: string[], rows: (string | number | boolean)[][]): string {
  return [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((r) => r.map(escapeCsvCell).join(',')),
  ].join('\n');
}

function toTallyDate(isoDate: string): string {
  const clean = isoDate.replace(/[^0-9]/g, '');
  if (clean.length === 8) return clean;
  return new Date().toISOString().slice(0, 10).replace(/-/g, '');
}

function resolveTallyVoucherType(booking: BookingRecord): string {
  switch (booking.documentType) {
    case 'CREDIT_NOTE':
    case 'REFUND':
      return 'Credit Note';
    case 'RECEIPT':
      return 'Receipt';
    case 'EXPENSE':
      return 'Purchase';
    case 'VOUCHER':
      return 'Journal';
    default:
      return 'Sales';
  }
}

export function buildTallyPrimeXml(
  bookings: BookingRecord[],
  resolveJournal: (b: BookingRecord) => AccountingEntriesBundle = defaultJournalResolver
): string {
  const vouchers = bookings
    .map((booking) => {
      const journal = resolveJournal(booking);
      const vchType = resolveTallyVoucherType(booking);
      const tallyDate = toTallyDate(booking.issueDate || booking.date);
      const partyName = booking.customerName || booking.passengerName || 'Walk-in Customer';
      const narration = `PNR ${booking.pnr} | Ticket ${booking.ticketNumber} | ${booking.airline} ${booking.sector} | Source ${booking.sourcePlatform ?? booking.supplierName}`;

      const ledgerEntries = journal.lines
        .map((line) => {
          const isDebit = line.debit > 0;
          const signedAmount = isDebit
            ? -roundPaise(line.debit)
            : roundPaise(line.credit);
          const isDeemedPositive = isDebit ? 'Yes' : 'No';
          return [
            '          <ALLLEDGERENTRIES.LIST>',
            `            <LEDGERNAME>${escapeXml(line.accountName)}</LEDGERNAME>`,
            `            <ISDEEMEDPOSITIVE>${isDeemedPositive}</ISDEEMEDPOSITIVE>`,
            `            <AMOUNT>${signedAmount.toFixed(2)}</AMOUNT>`,
            '          </ALLLEDGERENTRIES.LIST>',
          ].join('\n');
        })
        .join('\n');

      return [
        `      <TALLYMESSAGE xmlns:UDF="TallyUDF">`,
        `        <VOUCHER VCHTYPE="${escapeXml(vchType)}" ACTION="Create">`,
        `          <DATE>${escapeXml(tallyDate)}</DATE>`,
        `          <VOUCHERTYPENAME>${escapeXml(vchType)}</VOUCHERTYPENAME>`,
        `          <VOUCHERNUMBER>${escapeXml(booking.documentNumber)}</VOUCHERNUMBER>`,
        `          <PARTYLEDGERNAME>${escapeXml(partyName)}</PARTYLEDGERNAME>`,
        `          <PARTYGSTIN>${escapeXml(booking.customerGstin || booking.supplierGstin || '')}</PARTYGSTIN>`,
        `          <PLACEOFSUPPLY>${escapeXml(getStateName(booking.placeOfSupplyStateCode))}</PLACEOFSUPPLY>`,
        `          <NARRATION>${escapeXml(narration)}</NARRATION>`,
        ledgerEntries,
        `        </VOUCHER>`,
        `      </TALLYMESSAGE>`,
      ].join('\n');
    })
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<ENVELOPE>',
    '  <HEADER>',
    '    <TALLYREQUEST>Import Data</TALLYREQUEST>',
    '  </HEADER>',
    '  <BODY>',
    '    <IMPORTDATA>',
    '      <REQUESTDESC>',
    '        <REPORTNAME>Vouchers</REPORTNAME>',
    '      </REQUESTDESC>',
    '      <REQUESTDATA>',
    vouchers,
    '      </REQUESTDATA>',
    '    </IMPORTDATA>',
    '  </BODY>',
    '</ENVELOPE>',
  ].join('\n');
}

function buildTraacsCsv(bookings: BookingRecord[]): string {
  const headers = [
    'Doc Type',
    'Doc No',
    'Issue Date',
    'PNR',
    'Ticket No',
    'Passenger',
    'Customer Name',
    'Customer GSTIN',
    'Sector',
    'Airline',
    'Supplier',
    'Place Of Supply',
    'Currency',
    'Base Fare',
    'Airport Charges',
    'Airline Taxes',
    'Service Fee',
    'Discount',
    'Commission',
    'CGST',
    'SGST',
    'IGST',
    'Total GST',
    'Final Bill Amount',
    'Payment Mode',
    'Bank Reference',
  ];
  const rows = bookings.map((b) => [
    b.documentType,
    b.documentNumber,
    b.issueDate || b.date,
    b.pnr,
    b.ticketNumber,
    b.passengerName,
    b.customerName || b.passengerName,
    b.customerGstin || '',
    b.sector,
    b.airline,
    b.sourcePlatform || b.supplierName,
    b.placeOfSupplyStateCode,
    b.currency || 'INR',
    b.basicFare.toFixed(2),
    (b.airportCharges ?? 0).toFixed(2),
    b.taxesTotal.toFixed(2),
    b.taxableServiceFee.toFixed(2),
    b.discount.toFixed(2),
    b.commission.toFixed(2),
    b.cgst.toFixed(2),
    b.sgst.toFixed(2),
    b.igst.toFixed(2),
    b.gstAmount.toFixed(2),
    b.finalBillAmount.toFixed(2),
    b.paymentMode || '',
    b.bankReference || '',
  ]);
  return toCsvTable(headers, rows);
}

function buildZohoBooksCsv(bookings: BookingRecord[]): string {
  const headers = [
    'Invoice Number',
    'Invoice Date',
    'Due Date',
    'Invoice Status',
    'Customer Name',
    'GST Identification Number (GSTIN)',
    'Place Of Supply',
    'Currency Code',
    'Item Name',
    'SAC',
    'Item Price',
    'Service Fee',
    'Tax Name',
    'Tax Percentage',
    'CGST',
    'SGST',
    'IGST',
    'Discount',
    'Total',
    'Reference Number',
  ];
  const rows = bookings.map((b) => [
    b.documentNumber,
    b.issueDate || b.date,
    b.dueDate || b.issueDate || b.date,
    b.documentType === 'CREDIT_NOTE' || b.documentType === 'REFUND' ? 'Credit Note' : 'Sent',
    b.customerName || b.passengerName,
    b.customerGstin || '',
    getStateName(b.placeOfSupplyStateCode),
    b.currency || 'INR',
    `Air Ticket (${b.airline} ${b.sector || b.pnr})`,
    '998551',
    roundPaise(b.basicFare + b.taxesTotal).toFixed(2),
    b.taxableServiceFee.toFixed(2),
    b.supplyType === 'INTRA_STATE' ? 'GST' : 'IGST',
    b.gstRate.toFixed(2),
    b.cgst.toFixed(2),
    b.sgst.toFixed(2),
    b.igst.toFixed(2),
    b.discount.toFixed(2),
    b.finalBillAmount.toFixed(2),
    b.pnr,
  ]);
  return toCsvTable(headers, rows);
}

function buildZohoExpenseCsv(bookings: BookingRecord[]): string {
  const headers = [
    'Expense Date',
    'Merchant Name',
    'Category Name',
    'Currency',
    'Amount',
    'Tax Name',
    'Tax Amount',
    'Description',
    'Reference#',
    'Payment Mode',
    'Customer Name',
  ];
  const rows = bookings.map((b) => [
    b.issueDate || b.date,
    b.airline || b.supplierName,
    'Air Travel',
    b.currency || 'INR',
    b.finalBillAmount.toFixed(2),
    b.supplyType === 'INTRA_STATE' ? 'CGST+SGST 18%' : 'IGST 18%',
    b.gstAmount.toFixed(2),
    `PNR ${b.pnr} | Ticket ${b.ticketNumber} (${b.sector})`,
    b.documentNumber,
    b.paymentMode || 'Corporate Card',
    b.customerName || b.passengerName,
  ]);
  return toCsvTable(headers, rows);
}

function buildQuickBooksCsv(bookings: BookingRecord[]): string {
  const headers = [
    '*InvoiceNo',
    '*Customer',
    '*InvoiceDate',
    '*DueDate',
    'Currency',
    'Memo',
    '*Item(Product/Service)',
    'ItemDescription',
    'ItemQuantity',
    '*ItemRate',
    '*ItemAmount',
    'ItemTaxCode',
    'ItemTaxAmount',
  ];
  const rows = bookings.map((b) => [
    b.documentNumber,
    b.customerName || b.passengerName,
    b.issueDate || b.date,
    b.dueDate || b.issueDate || b.date,
    b.currency || 'INR',
    `PNR ${b.pnr} | Ticket ${b.ticketNumber}`,
    'Air Ticketing & Service Fee',
    `${b.airline} ${b.sector} (${b.pnr})`,
    1,
    roundPaise(b.basicFare + b.taxesTotal + b.taxableServiceFee - b.discount).toFixed(2),
    b.finalBillAmount.toFixed(2),
    b.supplyType === 'INTRA_STATE' ? 'GST18' : 'IGST18',
    b.gstAmount.toFixed(2),
  ]);
  return toCsvTable(headers, rows);
}

function buildVyaparCsv(bookings: BookingRecord[]): string {
  const headers = [
    'Invoice No',
    'Date',
    'Sale/Purchase',
    'Party Name',
    'Party GSTIN',
    'Place of Supply',
    'Item Name',
    'HSN/SAC',
    'Basic Fare',
    'Taxes',
    'Service Fee',
    'Discount',
    'CGST',
    'SGST',
    'IGST',
    'Total Amount',
    'Payment Type',
    'Paid Amount',
  ];
  const rows = bookings.map((b) => [
    b.documentNumber,
    b.issueDate || b.date,
    b.documentType === 'EXPENSE' ? 'Purchase' : 'Sale',
    b.customerName || b.passengerName,
    b.customerGstin || '',
    b.placeOfSupplyStateCode,
    `Flight ${b.airline} ${b.sector} (PNR ${b.pnr})`,
    '998551',
    b.basicFare.toFixed(2),
    b.taxesTotal.toFixed(2),
    b.taxableServiceFee.toFixed(2),
    b.discount.toFixed(2),
    b.cgst.toFixed(2),
    b.sgst.toFixed(2),
    b.igst.toFixed(2),
    b.finalBillAmount.toFixed(2),
    b.paymentMode || 'Bank',
    b.documentType === 'RECEIPT' ? b.finalBillAmount.toFixed(2) : '0.00',
  ]);
  return toCsvTable(headers, rows);
}

function buildMargErpCsv(bookings: BookingRecord[]): string {
  const headers = [
    'VchNo',
    'VchDate',
    'PartyCode',
    'PartyName',
    'PartyGSTIN',
    'ItemDesc',
    'PNR',
    'TicketNo',
    'BasicAmt',
    'TaxAmt',
    'ServiceFee',
    'CGST',
    'SGST',
    'IGST',
    'NetAmt',
    'PayMode',
    'BankRef',
  ];
  const rows = bookings.map((b) => [
    b.documentNumber,
    b.issueDate || b.date,
    b.customerGstin || b.pnr,
    b.customerName || b.passengerName,
    b.customerGstin || '',
    `${b.airline} ${b.sector}`,
    b.pnr,
    b.ticketNumber,
    b.basicFare.toFixed(2),
    b.taxesTotal.toFixed(2),
    b.taxableServiceFee.toFixed(2),
    b.cgst.toFixed(2),
    b.sgst.toFixed(2),
    b.igst.toFixed(2),
    b.finalBillAmount.toFixed(2),
    b.paymentMode || '',
    b.bankReference || '',
  ]);
  return toCsvTable(headers, rows);
}

function buildBusyCsv(bookings: BookingRecord[]): string {
  const headers = [
    'Vch Series',
    'Vch Date',
    'Vch Type',
    'Vch/Bill No',
    'Party Name',
    'Party GSTIN',
    'Mat Center',
    'SAC Code',
    'Basic Amt',
    'Taxes',
    'Service Charge',
    'CGST',
    'SGST',
    'IGST',
    'Bill Amt',
    'Narration',
  ];
  const rows = bookings.map((b) => [
    'Main',
    b.issueDate || b.date,
    resolveTallyVoucherType(b),
    b.documentNumber,
    b.customerName || b.passengerName,
    b.customerGstin || '',
    'Head Office',
    '998551',
    b.basicFare.toFixed(2),
    b.taxesTotal.toFixed(2),
    b.taxableServiceFee.toFixed(2),
    b.cgst.toFixed(2),
    b.sgst.toFixed(2),
    b.igst.toFixed(2),
    b.finalBillAmount.toFixed(2),
    `PNR ${b.pnr} | Ticket ${b.ticketNumber} (${b.airline})`,
  ]);
  return toCsvTable(headers, rows);
}

function buildMyBillBookCsv(bookings: BookingRecord[]): string {
  const headers = [
    'Invoice Number',
    'Invoice Date',
    'Due Date',
    'Party Name',
    'Party GSTIN',
    'State Code',
    'Item Name',
    'SAC',
    'Taxable Value',
    'CGST',
    'SGST',
    'IGST',
    'Total Invoice Value',
    'Payment Mode',
  ];
  const rows = bookings.map((b) => [
    b.documentNumber,
    b.issueDate || b.date,
    b.dueDate || b.issueDate || b.date,
    b.customerName || b.passengerName,
    b.customerGstin || '',
    b.placeOfSupplyStateCode,
    `Flight Booking ${b.airline} ${b.sector} (${b.pnr})`,
    '998551',
    b.taxableServiceFee.toFixed(2),
    b.cgst.toFixed(2),
    b.sgst.toFixed(2),
    b.igst.toFixed(2),
    b.finalBillAmount.toFixed(2),
    b.paymentMode || '',
  ]);
  return toCsvTable(headers, rows);
}

function buildRefrensCsv(bookings: BookingRecord[]): string {
  const headers = [
    'Document Type',
    'Invoice #',
    'Issue Date',
    'Due Date',
    'Client Name',
    'Client Email',
    'Client GSTIN',
    'Place of Supply',
    'Currency',
    'Item',
    'SAC',
    'Basic Fare',
    'Taxes',
    'Service Fee',
    'Tax Amount',
    'Discount',
    'Total',
    'Reference',
  ];
  const rows = bookings.map((b) => [
    b.documentType,
    b.documentNumber,
    b.issueDate || b.date,
    b.dueDate || b.issueDate || b.date,
    b.customerName || b.passengerName,
    b.passengerEmail || '',
    b.customerGstin || '',
    getStateName(b.placeOfSupplyStateCode),
    b.currency || 'INR',
    `Flight Ticket (${b.airline} ${b.sector})`,
    '998551',
    b.basicFare.toFixed(2),
    b.taxesTotal.toFixed(2),
    b.taxableServiceFee.toFixed(2),
    b.gstAmount.toFixed(2),
    b.discount.toFixed(2),
    b.finalBillAmount.toFixed(2),
    `${b.pnr} / ${b.ticketNumber}`,
  ]);
  return toCsvTable(headers, rows);
}

function buildTallyCsv(
  bookings: BookingRecord[],
  resolveJournal: (b: BookingRecord) => AccountingEntriesBundle
): string {
  const headers = [
    'Voucher Date',
    'Voucher Type',
    'Voucher Number',
    'Party Ledger',
    'Party GSTIN',
    'Place Of Supply',
    'Ledger Name',
    'Dr Amount',
    'Cr Amount',
    'Currency',
    'Narration',
  ];
  const rows: (string | number | boolean)[][] = [];
  for (const b of bookings) {
    const journal = resolveJournal(b);
    const vchType = resolveTallyVoucherType(b);
    for (const line of journal.lines) {
      rows.push([
        b.issueDate || b.date,
        vchType,
        b.documentNumber,
        b.customerName || b.passengerName,
        b.customerGstin || '',
        getStateName(b.placeOfSupplyStateCode),
        line.accountName,
        line.debit.toFixed(2),
        line.credit.toFixed(2),
        b.currency || 'INR',
        line.memo,
      ]);
    }
  }
  return toCsvTable(headers, rows);
}

function buildJsonExport(
  bookings: BookingRecord[],
  platform: TargetPlatform,
  resolveJournal: (b: BookingRecord) => AccountingEntriesBundle
): string {
  const payload = {
    platform,
    exportedAt: new Date().toISOString(),
    recordCount: bookings.length,
    records: bookings.map((b) => ({
      documentType: b.documentType,
      documentNumber: b.documentNumber,
      issueDate: b.issueDate || b.date,
      dueDate: b.dueDate ?? null,
      sourcePlatform: b.sourcePlatform ?? b.supplierName,
      targetPlatform: platform,
      pnr: b.pnr,
      ticketNumber: b.ticketNumber,
      passengerName: b.passengerName,
      customerName: b.customerName ?? b.passengerName,
      customerGstin: b.customerGstin ?? null,
      supplierName: b.supplierName,
      supplierGstin: b.supplierGstin,
      placeOfSupplyStateCode: b.placeOfSupplyStateCode,
      currency: b.currency ?? 'INR',
      basicFare: b.basicFare,
      airportCharges: b.airportCharges ?? 0,
      taxesTotal: b.taxesTotal,
      taxes: b.taxes,
      serviceFee: b.taxableServiceFee,
      commission: b.commission,
      discount: b.discount,
      cgst: b.cgst,
      sgst: b.sgst,
      igst: b.igst,
      gstAmount: b.gstAmount,
      finalBillAmount: b.finalBillAmount,
      refundStatus: b.refundStatus,
      paymentMode: b.paymentMode ?? null,
      bankReference: b.bankReference ?? null,
      status: getPlainStatusLabel(b.status),
      accountingEntries: resolveJournal(b),
      extraFields: b.extraFields ?? {},
    })),
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Zoho Books API-ready JSON payload (`invoices` / `creditnotes` structure with line items,
 * GST breakdown, place of supply, custom fields, and balanced double-entry journal lines).
 */
export function buildZohoBooksJson(
  bookings: BookingRecord[],
  resolveJournal: (b: BookingRecord) => AccountingEntriesBundle = defaultJournalResolver
): string {
  const payload = {
    platform: 'ZohoBooks',
    exportedAt: new Date().toISOString(),
    recordCount: bookings.length,
    invoices: bookings.map((b) => {
      const isCredit = b.documentType === 'CREDIT_NOTE' || b.documentType === 'REFUND';
      const baseRate = roundPaise(Math.abs(b.basicFare) + Math.abs(b.taxesTotal));
      const serviceRate = roundPaise(Math.abs(b.taxableServiceFee));
      const gstTotal = roundPaise(Math.abs(b.gstAmount));
      const taxBreakdown =
        b.supplyType === 'INTRA_STATE'
          ? [
              { name: 'CGST', percentage: roundPaise((b.gstRate || 18) / 2), amount: roundPaise(Math.abs(b.cgst)) },
              { name: 'SGST', percentage: roundPaise((b.gstRate || 18) / 2), amount: roundPaise(Math.abs(b.sgst)) },
            ]
          : [{ name: 'IGST', percentage: roundPaise(b.gstRate || 18), amount: roundPaise(Math.abs(b.igst)) }];

      return {
        document_type: isCredit ? 'creditnote' : 'invoice',
        reference_number: b.documentNumber,
        date: b.issueDate || b.date,
        due_date: b.dueDate ?? b.issueDate ?? b.date,
        customer_name: b.customerName ?? b.passengerName,
        gst_no: b.customerGstin ?? '',
        place_of_supply: b.placeOfSupplyStateCode,
        currency_code: b.currency ?? 'INR',
        is_inclusive_tax: false,
        discount: roundPaise(Math.abs(b.discount)),
        line_items: [
          {
            name: `Airfare & Airline Taxes (${b.airline} ${b.sector})`,
            description: `PNR ${b.pnr} | Ticket ${b.ticketNumber}`,
            quantity: 1,
            rate: baseRate,
            tax_percentage: 0,
            item_total: baseRate,
          },
          {
            name: 'Agency Service Fee',
            description: `Service fee for ${b.documentNumber}`,
            quantity: 1,
            rate: serviceRate,
            tax_percentage: roundPaise(b.gstRate || 18),
            tax_amount: gstTotal,
            item_total: roundPaise(serviceRate + gstTotal),
          },
        ],
        taxes: taxBreakdown,
        tax_total: gstTotal,
        total: roundPaise(Math.abs(b.finalBillAmount)),
        payment_mode: b.paymentMode ?? null,
        bank_reference: b.bankReference ?? null,
        custom_fields: Object.entries(b.extraFields ?? {}).map(([label, value]) => ({
          label,
          value,
        })),
        accounting_entries: resolveJournal(b),
      };
    }),
  };
  return JSON.stringify(payload, null, 2);
}

function buildTramsCsv(bookings: BookingRecord[]): string {
  const headers = [
    'Client No',
    'Branch Code',
    'Invoice No',
    'Invoice Date',
    'Due Date',
    'Document Type',
    'Passenger Name',
    'Customer Name',
    'Customer GSTIN',
    'Vendor Name',
    'Vendor GSTIN',
    'PNR',
    'Ticket No',
    'Airline',
    'Sector',
    'Fare Code',
    'Currency',
    'Base Fare',
    'Taxes',
    'Airport Charges',
    'Service Fee',
    'Commission',
    'Discount',
    'CGST',
    'SGST',
    'IGST',
    'Total GST',
    'Total Amount',
    'Payment Mode',
    'Bank Reference',
    'Refund Status',
    'Place of Supply',
  ];
  const rows = bookings.map((b) => [
    b.portalDetails?.resellerId ?? '',
    b.portalDetails?.costCenter ?? 'HO',
    b.documentNumber,
    b.issueDate || b.date,
    b.dueDate ?? '',
    b.documentType,
    b.passengerName,
    b.customerName ?? b.passengerName,
    b.customerGstin ?? '',
    b.supplierName,
    b.supplierGstin,
    b.pnr,
    b.ticketNumber,
    b.airline,
    b.sector,
    b.portalDetails?.fareType ?? 'PUB',
    b.currency ?? 'INR',
    roundPaise(b.basicFare),
    roundPaise(b.taxesTotal),
    roundPaise(b.airportCharges ?? 0),
    roundPaise(b.taxableServiceFee),
    roundPaise(b.commission),
    roundPaise(b.discount),
    roundPaise(b.cgst),
    roundPaise(b.sgst),
    roundPaise(b.igst),
    roundPaise(b.gstAmount),
    roundPaise(b.finalBillAmount),
    b.paymentMode ?? '',
    b.bankReference ?? '',
    b.refundStatus,
    `${b.placeOfSupplyStateCode}-${getStateName(b.placeOfSupplyStateCode)}`,
  ]);
  return toCsvTable(headers, rows);
}

function buildBizomCsv(bookings: BookingRecord[]): string {
  const headers = [
    'Distributor ID',
    'Outlet Code',
    'Outlet Name',
    'Outlet GSTIN',
    'Order No',
    'Invoice No',
    'Invoice Date',
    'Due Date',
    'Document Type',
    'Supplier Name',
    'Supplier GSTIN',
    'ERP Code',
    'Currency',
    'Place of Supply',
    'Taxable Base Fare',
    'Airline Taxes',
    'Airport Charges',
    'Service Fee',
    'Discount',
    'Commission',
    'CGST',
    'SGST',
    'IGST',
    'Total GST',
    'Net Bill Value',
    'Payment Mode',
    'Bank Reference',
    'Refund Status',
  ];
  const rows = bookings.map((b) => [
    b.portalDetails?.resellerId ?? '',
    b.portalDetails?.costCenter ?? b.pnr,
    b.customerName ?? b.passengerName,
    b.customerGstin ?? '',
    b.ticketNumber,
    b.documentNumber,
    b.issueDate || b.date,
    b.dueDate ?? '',
    b.documentType,
    b.supplierName,
    b.supplierGstin,
    b.portalDetails?.hsnSacCode ?? '998551',
    b.currency ?? 'INR',
    `${b.placeOfSupplyStateCode}-${getStateName(b.placeOfSupplyStateCode)}`,
    roundPaise(b.basicFare),
    roundPaise(b.taxesTotal),
    roundPaise(b.airportCharges ?? 0),
    roundPaise(b.taxableServiceFee),
    roundPaise(b.discount),
    roundPaise(b.commission),
    roundPaise(b.cgst),
    roundPaise(b.sgst),
    roundPaise(b.igst),
    roundPaise(b.gstAmount),
    roundPaise(b.finalBillAmount),
    b.paymentMode ?? '',
    b.bankReference ?? '',
    b.refundStatus,
  ]);
  return toCsvTable(headers, rows);
}

/**
 * Formula-safe & XML-safe export adapter covering all 13 supported target accounting platforms.
 */
export function exportBookingsForPlatform(
  bookings: BookingRecord[],
  options: PlatformExportOptions
): PlatformExportResult {
  const resolveJournal = options.resolveJournal ?? defaultJournalResolver;
  const active = options.includeDuplicates
    ? bookings
    : bookings.filter((b) => !b.isDuplicate);

  const defaultFormat: ExportFormat =
    options.platform === 'TallyPrime'
      ? 'xml'
      : options.platform === 'ZohoBooks'
        ? 'json'
        : 'csv';
  const format: ExportFormat = options.format ?? defaultFormat;
  const stamp = new Date().toISOString().slice(0, 10);
  const slug = options.platform.toLowerCase();

  if (format === 'json') {
    return {
      platform: options.platform,
      format: 'json',
      mimeType: 'application/json',
      fileName: `yatrabooks_${slug}_${stamp}.json`,
      content:
        options.platform === 'ZohoBooks'
          ? buildZohoBooksJson(active, resolveJournal)
          : buildJsonExport(active, options.platform, resolveJournal),
      recordCount: active.length,
    };
  }

  if (format === 'xml') {
    return {
      platform: options.platform,
      format: 'xml',
      mimeType: 'application/xml',
      fileName: `yatrabooks_${slug}_${stamp}.xml`,
      content: buildTallyPrimeXml(active, resolveJournal),
      recordCount: active.length,
    };
  }

  let content = '';
  switch (options.platform) {
    case 'Finbook':
      content = buildFinbookCsv(active);
      break;
    case 'TRAACS':
      content = buildTraacsCsv(active);
      break;
    case 'Trams':
      content = buildTramsCsv(active);
      break;
    case 'TallyPrime':
      content = buildTallyCsv(active, resolveJournal);
      break;
    case 'ZohoBooks':
      content = buildZohoBooksCsv(active);
      break;
    case 'ZohoExpense':
      content = buildZohoExpenseCsv(active);
      break;
    case 'QuickBooks':
      content = buildQuickBooksCsv(active);
      break;
    case 'Vyapar':
      content = buildVyaparCsv(active);
      break;
    case 'MargERP':
      content = buildMargErpCsv(active);
      break;
    case 'Busy':
      content = buildBusyCsv(active);
      break;
    case 'Bizom':
      content = buildBizomCsv(active);
      break;
    case 'myBillBook':
      content = buildMyBillBookCsv(active);
      break;
    case 'Refrens':
      content = buildRefrensCsv(active);
      break;
  }

  return {
    platform: options.platform,
    format: 'csv',
    mimeType: 'text/csv;charset=utf-8',
    fileName: `yatrabooks_${slug}_${stamp}.csv`,
    content,
    recordCount: active.length,
  };
}

export { buildFinbookJournalCsv };
