// src/issue-extractor.ts

interface ExtractedIssue {
  keywords: string[];
  errorCodes: string[];
  technology: string;
  suggestedChannels: string[]; // Changed to array for multiple channels
  product?: string;
}

// Enhanced product-to-channel mapping
const PRODUCT_CHANNEL_MAP: Record<string, { 
  channels: string[], 
  useSlack: boolean,
  description: string 
}> = {
  'vbcs': {
    channels: ['help-visualbuilder', 'help-vb-studio'],
    useSlack: true,
    description: 'Visual Builder Cloud Service'
  },
  'visual builder': {
    channels: ['help-visualbuilder', 'help-vb-studio'],
    useSlack: true,
    description: 'Visual Builder Cloud Service'
  },
  'jdbc': {
    channels: [],
    useSlack: false,
    description: 'JDBC - Use KB/Google search instead'
  },
  'database': {
    channels: ['database-support', 'acx-prometheus-db-alerts-critical'],
    useSlack: true,
    description: 'Database issues'
  },
  'kubernetes': {
    channels: ['devops', 'cloud-infra'],
    useSlack: true,
    description: 'Kubernetes/Container issues'
  },
  'oci': {
    channels: ['oci-support', 'cloud-infra'],
    useSlack: true,
    description: 'Oracle Cloud Infrastructure'
  }
};

// Technology keyword to product mapping
const TECH_TO_PRODUCT: Record<string, string> = {
  'vbcs': 'vbcs',
  'visual builder': 'vbcs',
  'vb studio': 'vbcs',
  'jdbc': 'jdbc',
  'oracle database': 'database',
  'k8s': 'kubernetes',
  'kubernetes': 'kubernetes',
  'docker': 'kubernetes',
  'oci': 'oci',
  'cloud': 'oci'
};

/**
 * Extract technical issues and context from SR content
 */
export function extractIssueFromSR(
  srData: any, 
  userSelectedProduct?: string
): ExtractedIssue {
  const text = [
    srData.summary || '',
    srData.description || '',
    srData.product || '',
    ...(srData.timeline?.map((m: any) => m.content) || [])
  ].join(' ').toLowerCase();

  // Extract error codes
  const errorCodes: string[] = [];
  const errorPatterns = [
    /\b(ORA-\d+)\b/gi,
    /\b(TNS-\d+)\b/gi,
    /\b(ERROR[-_]?\d+)\b/gi,
    /\b(ERR_[A-Z_]+)\b/gi,
    /\b([A-Z]+-\d+)\b/gi
  ];

  errorPatterns.forEach(pattern => {
    const matches = text.match(pattern);
    if (matches) {
      errorCodes.push(...matches.map(m => m.toUpperCase()));
    }
  });

  // Determine product
  let detectedProduct = 'general';
  
  // Priority 1: User selection
  if (userSelectedProduct && userSelectedProduct !== 'auto') {
    detectedProduct = userSelectedProduct.toLowerCase();
  } 
  // Priority 2: SR product field
  else if (srData.product) {
    const srProduct = srData.product.toLowerCase();
    detectedProduct = TECH_TO_PRODUCT[srProduct] || srProduct;
  }
  // Priority 3: Text analysis
  else {
    for (const [tech, product] of Object.entries(TECH_TO_PRODUCT)) {
      if (text.includes(tech.toLowerCase())) {
        detectedProduct = product;
        break;
      }
    }
  }

  // Get channel configuration
  const productConfig = PRODUCT_CHANNEL_MAP[detectedProduct] || {
    channels: [],
    useSlack: true,
    description: 'General'
  };

  // Extract keywords
  const stopWords = new Set(['the', 'is', 'at', 'which', 'on', 'a', 'an', 'and', 'or', 'but', 'in', 'with', 'to', 'for', 'of', 'as', 'this', 'that']);
  const words = text.split(/\s+/)
    .filter(w => w.length > 3 && !stopWords.has(w))
    .filter(w => /^[a-z]+$/.test(w));

  const wordFreq = new Map<string, number>();
  words.forEach(w => wordFreq.set(w, (wordFreq.get(w) || 0) + 1));

  const keywords = Array.from(wordFreq.entries())
    .filter(([_, count]) => count > 1)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([word]) => word);

  return {
    keywords,
    errorCodes: [...new Set(errorCodes)],
    technology: detectedProduct,
    suggestedChannels: productConfig.channels,
    product: detectedProduct
  };
}

/**
 * Build a smart Slack search query from extracted issue
 */
export function buildSlackQuery(issue: ExtractedIssue): string {
  const parts: string[] = [];

  // Priority 1: Error codes
  if (issue.errorCodes.length > 0) {
    parts.push(issue.errorCodes[0]);
  }

  // Priority 2: Technology/Product (if not general)
  if (issue.technology !== 'general') {
    parts.push(issue.technology);
  }

  // Priority 3: Top keywords
  parts.push(...issue.keywords.slice(0, 3));

  return parts.join(' ');
}

/**
 * Check if Slack search is recommended for this product
 */
export function shouldUseSlack(product: string): boolean {
  const config = PRODUCT_CHANNEL_MAP[product.toLowerCase()];
  return config?.useSlack ?? true;
}

/**
 * Get available products for dropdown
 */
export function getAvailableProducts(): Array<{value: string, label: string, useSlack: boolean}> {
  return [
    { value: 'auto', label: 'Auto-detect', useSlack: true },
    { value: 'vbcs', label: 'VBCS (Visual Builder)', useSlack: true },
    { value: 'jdbc', label: 'JDBC', useSlack: false },
    { value: 'database', label: 'Database', useSlack: true },
    { value: 'kubernetes', label: 'Kubernetes', useSlack: true },
    { value: 'oci', label: 'Oracle Cloud (OCI)', useSlack: true }
  ];
}
