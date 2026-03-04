import { useState } from 'react';
import { Settings, X, Server, Cpu, Palette, Bell, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { 
  Sheet, 
  SheetContent, 
  SheetHeader, 
  SheetTitle, 
  SheetTrigger,
  SheetFooter,
  SheetClose
} from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from 'sonner';

export interface CopilotSettings {
  // Backend
  apiUrl: string;
  ollamaUrl: string;
  ollamaModel: string;
  
  // Behavior
  autoAnalyze: boolean;
  autoOpenSidebar: boolean;
  showNotifications: boolean;
  
  // UI
  theme: 'dark' | 'light' | 'system';
  compactMode: boolean;
}

const DEFAULT_SETTINGS: CopilotSettings = {
  apiUrl: 'http://localhost:3000',
  ollamaUrl: 'http://localhost:11434',
  ollamaModel: 'gemma3',
  autoAnalyze: true,
  autoOpenSidebar: true,
  showNotifications: true,
  theme: 'dark',
  compactMode: false,
};

interface SettingsPanelProps {
  settings?: CopilotSettings;
  onSave?: (settings: CopilotSettings) => void;
}

export function SettingsPanel({ 
  settings: initialSettings = DEFAULT_SETTINGS,
  onSave 
}: SettingsPanelProps) {
  const [settings, setSettings] = useState<CopilotSettings>(initialSettings);
  const [isOpen, setIsOpen] = useState(false);

  const updateSetting = <K extends keyof CopilotSettings>(
    key: K, 
    value: CopilotSettings[K]
  ) => {
    setSettings(prev => ({ ...prev, [key]: value }));
  };

  const handleSave = () => {
    onSave?.(settings);
    localStorage.setItem('sr-copilot-settings', JSON.stringify(settings));
    toast.success('Settings saved');
    setIsOpen(false);
  };

  const handleReset = () => {
    setSettings(DEFAULT_SETTINGS);
    toast.info('Settings reset to defaults');
  };

  return (
    <Sheet open={isOpen} onOpenChange={setIsOpen}>
      <SheetTrigger asChild>
        <Button variant="ghost" size="icon" className="h-8 w-8">
          <Settings className="h-4 w-4" />
        </Button>
      </SheetTrigger>
      <SheetContent className="w-80 bg-background border-border">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <Settings className="h-5 w-5 text-oracle" />
            Copilot Settings
          </SheetTitle>
        </SheetHeader>

        <Tabs defaultValue="backend" className="mt-6">
          <TabsList className="grid w-full grid-cols-3 bg-muted/50">
            <TabsTrigger value="backend" className="text-xs">
              <Server className="h-3 w-3 mr-1" />
              Backend
            </TabsTrigger>
            <TabsTrigger value="behavior" className="text-xs">
              <Cpu className="h-3 w-3 mr-1" />
              Behavior
            </TabsTrigger>
            <TabsTrigger value="ui" className="text-xs">
              <Palette className="h-3 w-3 mr-1" />
              UI
            </TabsTrigger>
          </TabsList>

          <TabsContent value="backend" className="space-y-4 mt-4">
            <div className="space-y-2">
              <Label htmlFor="apiUrl" className="text-xs">API Server URL</Label>
              <Input
                id="apiUrl"
                value={settings.apiUrl}
                onChange={(e) => updateSetting('apiUrl', e.target.value)}
                placeholder="http://localhost:3000"
                className="h-8 text-xs"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="ollamaUrl" className="text-xs">Ollama URL</Label>
              <Input
                id="ollamaUrl"
                value={settings.ollamaUrl}
                onChange={(e) => updateSetting('ollamaUrl', e.target.value)}
                placeholder="http://localhost:11434"
                className="h-8 text-xs"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="ollamaModel" className="text-xs">LLM Model</Label>
              <Input
                id="ollamaModel"
                value={settings.ollamaModel}
                onChange={(e) => updateSetting('ollamaModel', e.target.value)}
                placeholder="gemma3"
                className="h-8 text-xs"
              />
              <p className="text-[10px] text-muted-foreground">
                Model must be available in your Ollama instance
              </p>
            </div>
          </TabsContent>

          <TabsContent value="behavior" className="space-y-4 mt-4">
            <div className="flex items-center justify-between">
              <div className="space-y-0.5">
                <Label className="text-xs">Auto-Analyze</Label>
                <p className="text-[10px] text-muted-foreground">
                  Automatically analyze SR when detected
                </p>
              </div>
              <Switch
                checked={settings.autoAnalyze}
                onCheckedChange={(v) => updateSetting('autoAnalyze', v)}
              />
            </div>

            <div className="flex items-center justify-between">
              <div className="space-y-0.5">
                <Label className="text-xs">Auto-Open Sidebar</Label>
                <p className="text-[10px] text-muted-foreground">
                  Open sidebar when SR page detected
                </p>
              </div>
              <Switch
                checked={settings.autoOpenSidebar}
                onCheckedChange={(v) => updateSetting('autoOpenSidebar', v)}
              />
            </div>

            <div className="flex items-center justify-between">
              <div className="space-y-0.5">
                <Label className="text-xs flex items-center gap-1">
                  <Bell className="h-3 w-3" />
                  Notifications
                </Label>
                <p className="text-[10px] text-muted-foreground">
                  Show toast notifications
                </p>
              </div>
              <Switch
                checked={settings.showNotifications}
                onCheckedChange={(v) => updateSetting('showNotifications', v)}
              />
            </div>
          </TabsContent>

          <TabsContent value="ui" className="space-y-4 mt-4">
            <div className="space-y-2">
              <Label className="text-xs">Theme</Label>
              <div className="grid grid-cols-3 gap-2">
                {(['dark', 'light', 'system'] as const).map((theme) => (
                  <Button
                    key={theme}
                    variant={settings.theme === theme ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => updateSetting('theme', theme)}
                    className="h-8 text-xs capitalize"
                  >
                    {theme}
                  </Button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between">
              <div className="space-y-0.5">
                <Label className="text-xs">Compact Mode</Label>
                <p className="text-[10px] text-muted-foreground">
                  Reduce spacing and padding
                </p>
              </div>
              <Switch
                checked={settings.compactMode}
                onCheckedChange={(v) => updateSetting('compactMode', v)}
              />
            </div>
          </TabsContent>
        </Tabs>

        <SheetFooter className="mt-6 gap-2">
          <Button 
            variant="ghost" 
            size="sm" 
            onClick={handleReset}
            className="text-xs"
          >
            Reset
          </Button>
          <Button 
            size="sm" 
            onClick={handleSave}
            className="text-xs"
          >
            <Save className="h-3 w-3 mr-1" />
            Save Changes
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

// Hook to load settings
export function loadSettings(): CopilotSettings {
  try {
    const stored = localStorage.getItem('sr-copilot-settings');
    if (stored) {
      return { ...DEFAULT_SETTINGS, ...JSON.parse(stored) };
    }
  } catch (e) {
    console.error('Failed to load settings:', e);
  }
  return DEFAULT_SETTINGS;
}
