// A nonactivating floating panel. Only an explicit request from the settings
// view borrows keyboard focus from the user's foreground application.
#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#include <fcntl.h>
#include <signal.h>
#include <sys/file.h>
#include <unistd.h>

static const CGFloat minWidth = 120, minHeight = 40, maxWidth = 900, maxHeight = 1600;

static CGFloat clamp(CGFloat n, CGFloat lo, CGFloat hi) {
  return MIN(MAX(n, lo), hi);
}

// The first visible frame is the primary display. On a changed desktop keep
// the display with the most overlap, or recover in the primary's top corner.
static NSRect visibleFrameFor(NSRect frame, NSArray<NSValue *> *screens) {
  NSRect visible = screens.firstObject.rectValue;
  CGFloat most = 0;
  for (NSValue *value in screens) {
    NSRect overlap = NSIntersectionRect(frame, value.rectValue);
    CGFloat area = overlap.size.width * overlap.size.height;
    if (area > most) { most = area; visible = value.rectValue; }
  }
  return visible;
}

static NSRect recoverFrame(NSRect frame, NSArray<NSValue *> *screens) {
  if (!screens.count) return frame;
  NSRect visible = visibleFrameFor(frame, screens);
  BOOL displaced = !NSIntersectsRect(frame, visible);
  CGFloat w = MIN(clamp(frame.size.width, minWidth, maxWidth), visible.size.width);
  CGFloat h = MIN(clamp(frame.size.height, minHeight, maxHeight), visible.size.height);
  CGFloat x = displaced ? NSMaxX(visible) - w - 24 : NSMinX(frame);
  CGFloat y = displaced ? NSMaxY(visible) - h - 24 : NSMaxY(frame) - h;
  return NSMakeRect(clamp(x, NSMinX(visible), NSMaxX(visible) - w),
                    clamp(y, NSMinY(visible), NSMaxY(visible) - h), w, h);
}

static NSArray<NSValue *> *visibleScreens(void) {
  NSMutableArray *frames = [NSMutableArray array];
  for (NSScreen *screen in NSScreen.screens) [frames addObject:[NSValue valueWithRect:screen.visibleFrame]];
  return frames;
}

@interface QuotaPanel : NSPanel
@property BOOL settingsOpen;
@property (strong) NSEvent *mouseDownEvent;
@end

@implementation QuotaPanel
- (BOOL)canBecomeKeyWindow { return self.settingsOpen; }
- (BOOL)canBecomeMainWindow { return NO; }
- (void)sendEvent:(NSEvent *)event {
  // WebKit delivers its script message asynchronously. Keep the mouse down
  // that actually began the gesture in this window for AppKit's drag API.
  if (event.type == NSEventTypeLeftMouseDown) self.mouseDownEvent = event;
  if (event.type == NSEventTypeLeftMouseUp) self.mouseDownEvent = nil;
  [super sendEvent:event];
}
@end

@interface QuotaController : NSObject <NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKScriptMessageHandler>
@property (strong) QuotaPanel *panel;
@property (strong) WKWebView *web;
@property (strong) NSVisualEffectView *glass;
@property BOOL titleVisible;
@property (strong) NSTimer *pointerTimer;
@property (copy) NSString *stateDir;
@property (copy) NSString *address;
@property NSRect compactFrame;
@property BOOL trackingSettingsDrag;
@property NSRect settingsDragStart;
@property NSRect compactDragStart;
@end

@implementation QuotaController
- (NSString *)framePath { return [self.stateDir stringByAppendingPathComponent:@"float-window.json"]; }

- (NSRect)savedFrame {
  NSArray *screens = visibleScreens();
  NSData *data = [NSData dataWithContentsOfFile:self.framePath];
  NSDictionary *d = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL] : nil;
  if ([d isKindOfClass:NSDictionary.class]) {
    BOOL valid = YES;
    for (NSString *key in @[@"x", @"y", @"width", @"height"]) {
      id value = d[key];
      if (![value isKindOfClass:NSNumber.class] || !isfinite([value doubleValue])) valid = NO;
    }
    if (valid && [d[@"width"] doubleValue] > 0 && [d[@"height"] doubleValue] > 0) {
      return recoverFrame(NSMakeRect([d[@"x"] doubleValue], [d[@"y"] doubleValue],
                                     [d[@"width"] doubleValue], [d[@"height"] doubleValue]), screens);
    }
  }
  NSRect visible = [NSScreen mainScreen].visibleFrame;
  return recoverFrame(NSMakeRect(NSMaxX(visible) - 384, NSMaxY(visible) - minHeight - 24, 360, minHeight), screens);
}

- (void)saveFrame {
  NSRect f = self.panel.settingsOpen ? self.compactFrame : self.panel.frame;
  NSDictionary *d = @{ @"x": @(f.origin.x), @"y": @(f.origin.y), @"width": @(f.size.width), @"height": @(f.size.height) };
  NSData *data = [NSJSONSerialization dataWithJSONObject:d options:0 error:NULL];
  [data writeToFile:self.framePath atomically:YES];
}

- (void)windowDidMove:(NSNotification *)n {
  if (self.trackingSettingsDrag) {
    NSRect start = self.settingsDragStart, moved = self.panel.frame;
    self.compactFrame = recoverFrame(NSOffsetRect(self.compactDragStart, NSMinX(moved) - NSMinX(start),
                                                  NSMaxY(moved) - NSMaxY(start)), visibleScreens());
  }
  [self saveFrame];
}
- (void)windowDidResize:(NSNotification *)n { [self saveFrame]; }
- (void)applicationWillTerminate:(NSNotification *)n { [self saveFrame]; }
- (void)applicationDidChangeScreenParameters:(NSNotification *)n {
  self.trackingSettingsDrag = NO;
  NSArray *screens = visibleScreens();
  if (self.panel.settingsOpen) self.compactFrame = recoverFrame(self.compactFrame, screens);
  [self.panel setFrame:recoverFrame(self.panel.frame, screens) display:YES];
  [self saveFrame];
}

- (void)setSettingsOpen:(BOOL)open {
  if (self.panel.settingsOpen == open) return;
  self.trackingSettingsDrag = NO;
  if (open) {
    self.compactFrame = self.panel.frame;
    self.panel.settingsOpen = YES;
    [self.panel makeKeyWindow];
    [self.panel makeFirstResponder:self.web];
  } else {
    self.panel.settingsOpen = NO;
    // Ordering out releases AppKit's nonactivating-panel keyboard focus.
    if (self.panel.isKeyWindow) [self.panel orderOut:nil];
    [self.panel setFrame:recoverFrame(self.compactFrame, visibleScreens()) display:YES];
    [self.panel orderFrontRegardless];
    [self saveFrame];
  }
}

- (void)userContentController:(WKUserContentController *)c didReceiveScriptMessage:(WKScriptMessage *)m {
  if (!m.frameInfo.isMainFrame || ![m.body isKindOfClass:NSDictionary.class]) return;
  NSDictionary *body = m.body;
  id op = body[@"op"];
  if ([op isEqual:@"drag"]) {
    NSEvent *down = self.panel.mouseDownEvent;
    if (!down || !(NSEvent.pressedMouseButtons & 1)) return;
    self.trackingSettingsDrag = self.panel.settingsOpen;
    self.settingsDragStart = self.panel.frame;
    self.compactDragStart = self.compactFrame;
    // AppKit hands off to WindowServer and returns immediately. Movement
    // notifications continue updating the saved compact location afterward.
    [self.panel performWindowDragWithEvent:down];
    self.panel.mouseDownEvent = nil;
  } else if ([op isEqual:@"settings"] && [body[@"open"] isKindOfClass:NSNumber.class]) {
    [self setSettingsOpen:[body[@"open"] boolValue]];
  } else if ([op isEqual:@"menu"]) {
    [self showMenu];
  } else if ([op isEqual:@"close"]) {
    [NSApp terminate:nil];
  } else if ([op isEqual:@"fit"] && [body[@"height"] isKindOfClass:NSNumber.class] && isfinite([body[@"height"] doubleValue])) {
    self.trackingSettingsDrag = NO;
    NSRect frame = self.panel.frame;
    NSArray *screens = visibleScreens();
    BOOL titleChanged = NO;
    if ([body[@"titleVisible"] isKindOfClass:NSNumber.class]) {
      BOOL visible = [body[@"titleVisible"] boolValue];
      titleChanged = visible != self.titleVisible;
      self.titleVisible = visible;
    }
    if (body[@"style"]) {
      self.glass.hidden = ![body[@"style"] isEqual:@"glass"] || self.panel.settingsOpen || NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceTransparency;
    }
    CGFloat max = MIN(maxHeight, visibleFrameFor(frame, screens).size.height - 24);
    if (!max) return;
    CGFloat height = MIN(clamp([body[@"height"] doubleValue], minHeight, maxHeight), max);
    NSNumber *width = body[@"width"];
    // The page asks for a width that fits its content (numbers adapts to the
    // longest row); anything sane is accepted and clamped by clamp().
    NSInteger asked = [width isKindOfClass:NSNumber.class] ? width.integerValue : 0;
    CGFloat preferred = (asked >= 120 && asked <= maxWidth) ? asked : frame.size.width;
    if (fabs(frame.size.height - height) > 0.5 || fabs(frame.size.width - preferred) > 0.5) {
      frame.size.width = preferred;
      // When the toolbar appears above the rows, leave the body under the pointer.
      if (!titleChanged || self.panel.settingsOpen) frame.origin.y += frame.size.height - height;
      frame.size.height = height;
      [self.panel setFrame:recoverFrame(frame, screens) display:YES];
    }
  } else if ([op isEqual:@"reload"]) {
    [self load];
  }
}

// The window is a card, not a document: its right click is the small menu
// people expect from one (open the plugin page, refresh, quit).
- (void)showMenu {
  NSMenu *menu = [[NSMenu alloc] initWithTitle:@""];
  // The service writes NovaDesk's language here; the menu speaks it too.
  NSString *lang = [NSString stringWithContentsOfFile:[self.stateDir stringByAppendingPathComponent:@"lang"]
                                             encoding:NSUTF8StringEncoding error:nil];
  lang = [lang stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  NSDictionary<NSString *, NSArray<NSString *> *> *labels = @{
    @"en": @[@"Open NovaDesk", @"Refresh data", @"Quit"],
    @"zh-TW": @[@"開啟 NovaDesk", @"重新整理資料", @"結束"],
    @"ja": @[@"NovaDesk を開く", @"データを更新", @"終了"],
    @"de": @[@"NovaDesk öffnen", @"Daten aktualisieren", @"Beenden"],
  };
  NSArray<NSString *> *titles = labels[lang] ?: @[@"打开 NovaDesk", @"刷新数据", @"退出"];
  NSArray<NSArray<NSString *> *> *items = @[
    @[titles[0], @"settings"],
    @[titles[1], @"refresh"],
    @[titles[2], @"close"],
  ];
  for (NSArray<NSString *> *pair in items) {
    NSMenuItem *item = [[NSMenuItem alloc] initWithTitle:pair[0] action:@selector(menuPicked:) keyEquivalent:@""];
    item.target = self;
    item.representedObject = pair[1];
    [menu addItem:item];
  }
  NSPoint screen = [NSEvent mouseLocation];
  NSPoint inWindow = [self.panel convertPointFromScreen:screen];
  NSPoint inWeb = [self.web convertPoint:inWindow fromView:nil];
  [menu popUpMenuPositioningItem:nil atLocation:inWeb inView:self.web];
}

- (void)menuPicked:(NSMenuItem *)item {
  NSString *action = [item.representedObject isKindOfClass:NSString.class] ? item.representedObject : @"";
  NSString *js = [NSString stringWithFormat:@"window.qhudMenu && window.qhudMenu('%@')", action];
  [self.web evaluateJavaScript:js completionHandler:nil];
}

- (void)load {
  NSURL *url = [NSURL URLWithString:self.address];
  if (url) [self.web loadRequest:[NSURLRequest requestWithURL:url]];
}
- (void)webView:(WKWebView *)w didStartProvisionalNavigation:(WKNavigation *)n { [self setSettingsOpen:NO]; }
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)w { [self load]; }
- (void)webView:(WKWebView *)w didFailProvisionalNavigation:(WKNavigation *)n withError:(NSError *)e {
  if (e.code == NSURLErrorCancelled) return;
  __weak QuotaController *weak = self;
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 3 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{ [weak load]; });
}

- (void)start {
  WKWebViewConfiguration *config = [WKWebViewConfiguration new];
  [config.userContentController addScriptMessageHandler:self name:@"frame"];
  config.websiteDataStore = [WKWebsiteDataStore nonPersistentDataStore];
  NSRect frame = [self savedFrame];
  self.web = [[WKWebView alloc] initWithFrame:NSMakeRect(0, 0, frame.size.width, frame.size.height) configuration:config];
  self.web.navigationDelegate = self;
  self.web.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  self.web.underPageBackgroundColor = [NSColor clearColor];
  @try { [self.web setValue:@NO forKey:@"drawsBackground"]; } @catch (NSException *e) { }

  self.panel = [[QuotaPanel alloc] initWithContentRect:frame
      styleMask:(NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel)
        backing:NSBackingStoreBuffered defer:NO];
  self.panel.opaque = NO;
  self.panel.backgroundColor = [NSColor clearColor];
  self.panel.hasShadow = YES;
  self.panel.becomesKeyOnlyIfNeeded = YES;
  self.panel.level = NSFloatingWindowLevel;
  self.panel.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces |
      NSWindowCollectionBehaviorFullScreenAuxiliary | NSWindowCollectionBehaviorStationary;
  self.panel.hidesOnDeactivate = NO;
  self.panel.releasedWhenClosed = NO;
  NSView *content = [[NSView alloc] initWithFrame:self.web.bounds];
  self.glass = [[NSVisualEffectView alloc] initWithFrame:content.bounds];
  self.glass.material = NSVisualEffectMaterialHUDWindow;
  self.glass.blendingMode = NSVisualEffectBlendingModeBehindWindow;
  self.glass.state = NSVisualEffectStateActive;
  self.glass.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  self.glass.wantsLayer = YES;
  self.glass.layer.cornerRadius = 14;
  self.glass.layer.masksToBounds = YES;
  self.glass.hidden = YES;
  [content addSubview:self.glass];
  [content addSubview:self.web];
  self.panel.contentView = content;
  self.panel.minSize = NSMakeSize(minWidth, minHeight);
  self.panel.maxSize = NSMakeSize(maxWidth, maxHeight);
  self.panel.delegate = self;
  [self.panel orderFrontRegardless];
  [self load];
  // A nonactivating WKWebView can miss pointerleave when another app is
  // active. WindowServer coordinates are authoritative for auto collapse.
  __weak QuotaController *weak = self;
  self.pointerTimer = [NSTimer scheduledTimerWithTimeInterval:0.25 repeats:YES block:^(NSTimer *timer) {
    QuotaController *c = weak;
    if (!c) { [timer invalidate]; return; }
    BOOL inside = NSPointInRect(NSEvent.mouseLocation, c.panel.frame);
    NSString *js = [NSString stringWithFormat:@"window.dispatchEvent(new CustomEvent('native-pointer',{detail:{inside:%@}}));", inside ? @"true" : @"false"];
    [c.web evaluateJavaScript:js completionHandler:nil];
  }];
}
@end

// Hold a separate, permanent lock inode for the entire process lifetime. The
// owner alone publishes and removes float.pid. SIGKILL releases the lock too.
static char pidPath[PATH_MAX];
static void removePid(void) { unlink(pidPath); }

int main(int argc, const char *argv[]) {
  @autoreleasepool {
    if (argc == 2 && strcmp(argv[1], "--check") == 0) { puts("ok"); return 0; }
    if (argc != 3) { fprintf(stderr, "usage: float-helper <url> <state-dir>\n"); return 2; }
    NSString *dir = [NSString stringWithUTF8String:argv[2]];
    int lock = open([[dir stringByAppendingPathComponent:@"float.lock"] fileSystemRepresentation], O_CREAT | O_RDWR | O_CLOEXEC, 0600);
    if (lock < 0) { perror("float.lock"); return 1; }
    if (flock(lock, LOCK_EX | LOCK_NB) < 0) return errno == EWOULDBLOCK ? 0 : 1;
    int pathLength = snprintf(pidPath, sizeof(pidPath), "%s/float.pid", argv[2]);
    if (pathLength < 0 || (size_t)pathLength >= sizeof(pidPath)) return 1;
    NSApplication *app = [NSApplication sharedApplication];
    [app setActivationPolicy:NSApplicationActivationPolicyAccessory];
    __attribute__((objc_precise_lifetime)) QuotaController *controller = [QuotaController new];
    controller.address = [NSString stringWithUTF8String:argv[1]];
    controller.stateDir = dir;
    app.delegate = controller;
    // Deliver termination on AppKit's run loop. Stdio, Cocoa and atexit
    // cleanup must never run in an asynchronous POSIX signal handler.
    __attribute__((objc_precise_lifetime)) NSMutableArray *sources = [NSMutableArray array];
    for (NSNumber *number in @[@SIGTERM, @SIGINT, @SIGHUP, @SIGUSR1]) {
      int sig = number.intValue;
      signal(sig, SIG_IGN);
      dispatch_source_t source = dispatch_source_create(DISPATCH_SOURCE_TYPE_SIGNAL, sig, 0, dispatch_get_main_queue());
      dispatch_source_set_event_handler(source, ^{
        if (sig == SIGUSR1) {
          [controller setSettingsOpen:NO];
          [controller applicationDidChangeScreenParameters:[NSNotification notificationWithName:NSApplicationDidChangeScreenParametersNotification object:app]];
          [controller.panel orderFrontRegardless];
        } else {
          [NSApp terminate:nil];
        }
      });
      [sources addObject:source];
      dispatch_resume(source);
    }
    [controller start];
    if (![[NSString stringWithFormat:@"%d\nreopen-v1\n", getpid()] writeToFile:[NSString stringWithUTF8String:pidPath]
              atomically:YES encoding:NSUTF8StringEncoding error:NULL]) return 1;
    atexit(removePid);
    [app run];
  }
  return 0;
}
