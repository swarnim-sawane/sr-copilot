import { useState, useEffect } from 'react';
import { BarChart, Bar, PieChart, Pie, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { TrendingUp, AlertCircle, Clock, CheckCircle2, ArrowLeft, Activity } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useNavigate } from 'react-router-dom';
import { listSRs, getSRStats } from '@/api/api';

export function Analytics() {
  const [srs, setSRs] = useState<any[]>([]);
  const [stats, setStats] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    try {
      const [srsData, statsData] = await Promise.all([
        listSRs(),
        getSRStats().catch(() => null)
      ]);
      
      setSRs(srsData);
      setStats(statsData || calculateStats(srsData));
    } catch (error) {
      console.error('Failed to load data:', error);
    } finally {
      setLoading(false);
    }
  };

  const calculateStats = (srsData: any[]) => ({
    total: srsData.length,
    working: srsData.filter(sr => sr.status === 'Working').length,
    closed: srsData.filter(sr => sr.status === 'Closed').length,
    escalated: srsData.filter(sr => sr.status === 'Escalated').length,
    bySeverity: {
      '1': srsData.filter(sr => sr.severity === '1').length,
      '2': srsData.filter(sr => sr.severity === '2').length,
      '3': srsData.filter(sr => sr.severity === '3').length,
      '4': srsData.filter(sr => sr.severity === '4').length,
    }
  });

  const severityData = stats ? [
    { name: 'Sev 1', value: stats.bySeverity?.['1'] || 0, color: '#DC2626' },
    { name: 'Sev 2', value: stats.bySeverity?.['2'] || 0, color: '#EA580C' },
    { name: 'Sev 3', value: stats.bySeverity?.['3'] || 0, color: '#CA8A04' },
    { name: 'Sev 4', value: stats.bySeverity?.['4'] || 0, color: '#2563EB' },
  ] : [];

  const statusData = stats ? [
    { name: 'Working', value: stats.working },
    { name: 'Closed', value: stats.closed },
    { name: 'Escalated', value: stats.escalated },
  ] : [];

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Activity className="h-6 w-6 animate-pulse text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background p-8">
      <div className="max-w-7xl mx-auto">
        {/* Header */}
        <div className="flex items-center gap-4 mb-8">
          <Button 
            variant="ghost" 
            size="icon" 
            onClick={() => navigate('/')}
          >
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-3xl font-semibold tracking-tight mb-1">Analytics</h1>
            <p className="text-sm text-muted-foreground">Service request insights and metrics</p>
          </div>
        </div>

        {/* Stats Grid */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-6 mb-8">
          <div className="bg-card border border-border rounded-lg p-6 hover-scale">
            <div className="flex items-center gap-3 mb-4">
              <div className="h-10 w-10 rounded-lg bg-primary/10 flex items-center justify-center">
                <TrendingUp className="h-5 w-5 text-primary" />
              </div>
            </div>
            <div className="text-2xl font-semibold mb-1">{stats?.total || 0}</div>
            <div className="text-sm text-muted-foreground">Total SRs</div>
          </div>

          <div className="bg-card border border-border rounded-lg p-6 hover-scale">
            <div className="flex items-center gap-3 mb-4">
              <div className="h-10 w-10 rounded-lg bg-blue-500/10 flex items-center justify-center">
                <Clock className="h-5 w-5 text-blue-600" />
              </div>
            </div>
            <div className="text-2xl font-semibold mb-1">{stats?.working || 0}</div>
            <div className="text-sm text-muted-foreground">Working</div>
          </div>

          <div className="bg-card border border-border rounded-lg p-6 hover-scale">
            <div className="flex items-center gap-3 mb-4">
              <div className="h-10 w-10 rounded-lg bg-green-500/10 flex items-center justify-center">
                <CheckCircle2 className="h-5 w-5 text-green-600" />
              </div>
            </div>
            <div className="text-2xl font-semibold mb-1">{stats?.closed || 0}</div>
            <div className="text-sm text-muted-foreground">Closed</div>
          </div>

          <div className="bg-card border border-border rounded-lg p-6 hover-scale">
            <div className="flex items-center gap-3 mb-4">
              <div className="h-10 w-10 rounded-lg bg-red-500/10 flex items-center justify-center">
                <AlertCircle className="h-5 w-5 text-red-600" />
              </div>
            </div>
            <div className="text-2xl font-semibold mb-1">{stats?.escalated || 0}</div>
            <div className="text-sm text-muted-foreground">Escalated</div>
          </div>
        </div>

        {/* Charts */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Severity Distribution */}
          <div className="bg-card border border-border rounded-lg p-6">
            <h3 className="text-lg font-semibold mb-6">Severity Distribution</h3>
            <ResponsiveContainer width="100%" height={300}>
              <PieChart>
                <Pie
                  data={severityData}
                  cx="50%"
                  cy="50%"
                  labelLine={false}
                  label={(entry) => `${entry.name}: ${entry.value}`}
                  outerRadius={100}
                  fill="#8884d8"
                  dataKey="value"
                >
                  {severityData.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
          </div>

          {/* Status Overview */}
          <div className="bg-card border border-border rounded-lg p-6">
            <h3 className="text-lg font-semibold mb-6">Status Overview</h3>
            <ResponsiveContainer width="100%" height={300}>
              <BarChart data={statusData}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="name" stroke="hsl(var(--muted-foreground))" fontSize={12} />
                <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} />
                <Tooltip />
                <Bar dataKey="value" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
}
