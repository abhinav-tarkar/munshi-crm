'use strict';
/* Records: field definitions. */

const LIFECYCLE = ['prospect', 'opportunity', 'customer', 'partner', 'churned'];
const FIELDS = {
  leads: [
    { k: 'first_name', label: 'First name' }, { k: 'last_name', label: 'Last name' },
    { k: 'email', label: 'Email', type: 'email' }, { k: 'phone', label: 'Phone', type: 'tel' },
    { k: 'company_name', label: 'Company' }, { k: 'title', label: 'Job title' },
    { k: 'website', label: 'Website' }, { k: 'city', label: 'City' }, { k: 'country', label: 'Country' },
    { k: 'source', label: 'Source', type: 'select-or-text', options: () => App.meta.lead_sources },
    { k: 'status', label: 'Status', options: () => Object.keys(STATUS_LABEL).filter(s => s !== 'converted').map(s => ({ value: s, label: STATUS_LABEL[s] })), default: 'new' },
    { k: 'rating', label: 'Rating', options: ['hot', 'warm', 'cold'], empty: 'Automatic from score' },
    { k: 'owner_id', label: 'Owner', type: 'user' }, { k: 'tags', label: 'Tags', placeholder: 'comma, separated' },
    { k: 'consent_marketing', label: 'Consent', type: 'checkbox', checkLabel: 'Agreed to receive marketing emails' },
    { k: 'message', label: 'Message / requirements', type: 'textarea', span: true },
  ],
  contacts: [
    { k: 'first_name', label: 'First name' }, { k: 'last_name', label: 'Last name' },
    { k: 'email', label: 'Email', type: 'email' }, { k: 'phone', label: 'Phone', type: 'tel' },
    { k: 'title', label: 'Job title' }, { k: 'company_id', label: 'Company', type: 'company' },
    { k: 'lifecycle', label: 'Lifecycle stage', options: LIFECYCLE, default: 'prospect' }, { k: 'owner_id', label: 'Owner', type: 'user' },
    { k: 'source', label: 'Source', type: 'select-or-text', options: () => App.meta.lead_sources },
    { k: 'linkedin', label: 'LinkedIn URL' }, { k: 'city', label: 'City' }, { k: 'country', label: 'Country' },
    { k: 'tags', label: 'Tags' }, { k: 'do_not_email', label: 'Email', type: 'checkbox', checkLabel: 'Do not email this contact' },
    { k: 'consent_marketing', label: 'Consent', type: 'checkbox', checkLabel: 'Agreed to receive marketing emails' },
    { k: 'notes', label: 'Notes', type: 'textarea', span: true },
  ],
  companies: [
    { k: 'name', label: 'Company name', required: true }, { k: 'website', label: 'Website' },
    { k: 'industry', label: 'Industry' }, { k: 'size', label: 'Employees', options: ['1-10', '11-50', '51-200', '201-1000', '1000+'] },
    { k: 'phone', label: 'Phone' }, { k: 'annual_revenue', label: 'Annual revenue', type: 'number' },
    { k: 'city', label: 'City' }, { k: 'country', label: 'Country' }, { k: 'owner_id', label: 'Owner', type: 'user' },
    { k: 'tags', label: 'Tags' }, { k: 'address', label: 'Address', type: 'textarea', rows: 2, span: true },
    { k: 'notes', label: 'Notes', type: 'textarea', span: true },
  ],
  deals: [
    { k: 'title', label: 'Deal name', required: true, span: true }, { k: 'value', label: 'Value', type: 'number' },
    { k: 'stage_id', label: 'Stage', type: 'stage' }, { k: 'expected_close', label: 'Expected close', type: 'date' },
    { k: 'owner_id', label: 'Owner', type: 'user' }, { k: 'contact_id', label: 'Contact', type: 'contact' },
    { k: 'company_id', label: 'Company', type: 'company' },
    { k: 'source', label: 'Source', type: 'select-or-text', options: () => App.meta.lead_sources }, { k: 'tags', label: 'Tags' },
    { k: 'notes', label: 'Notes', type: 'textarea', span: true },
  ],
  tasks: [
    { k: 'title', label: 'Task', required: true, span: true },
    { k: 'type', label: 'Type', options: ['call', 'email', 'meeting', 'follow_up', 'todo'], default: 'call' },
    { k: 'priority', label: 'Priority', options: ['low', 'normal', 'high'], default: 'normal' },
    { k: 'due_at', label: 'Due', type: 'datetime' }, { k: 'assigned_to', label: 'Assigned to', type: 'user' },
    { k: 'description', label: 'Details', type: 'textarea', rows: 3, span: true },
  ],
  products: [
    { k: 'name', label: 'Product or service', required: true }, { k: 'sku', label: 'SKU / code' },
    { k: 'price', label: 'Unit price', type: 'number' }, { k: 'tax_rate', label: 'Tax %', type: 'number', default: 18 },
    { k: 'unit', label: 'Unit', placeholder: 'seat, month, hour…' }, { k: 'active', label: 'Status', type: 'checkbox', checkLabel: 'Available for quotes', default: 1 },
    { k: 'description', label: 'Description', type: 'textarea', rows: 2, span: true },
  ],
};

const CF_ENTITIES = { leads: 1, contacts: 1, companies: 1, deals: 1 };
const fieldsFor = entity => CF_ENTITIES[entity] ? [...FIELDS[entity], ...cfFields(entity)] : FIELDS[entity];
