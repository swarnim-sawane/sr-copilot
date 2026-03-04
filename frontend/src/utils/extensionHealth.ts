export async function checkExtensionHealth(): Promise<boolean> {
  try {
    const response = await fetch('http://localhost:3000/stats', { 
      method: 'GET',
      signal: AbortSignal.timeout(3000) 
    });
    
    if (!response.ok) return false;
    
    const stats = await response.json();
    console.log('[Extension Health] Server stats:', stats);
    
    return true;
  } catch (error) {
    console.error('[Extension Health] Check failed:', error);
    return false;
  }
}

export async function waitForExtension(maxAttempts = 3): Promise<boolean> {
  for (let i = 0; i < maxAttempts; i++) {
    const healthy = await checkExtensionHealth();
    if (healthy) return true;
    
    console.log(`[Extension Health] Attempt ${i + 1}/${maxAttempts} failed, retrying...`);
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  
  return false;
}
