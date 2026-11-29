package realtime_test

import (
	"sync"
	"testing"
	"time"

	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/domain"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/realtime"
)

type recordingSession struct {
	mu     sync.Mutex
	frames []map[string]interface{}
	delay  time.Duration
}

func (r *recordingSession) SendJSON(v interface{}) error {
	r.mu.Lock()
	delay := r.delay
	r.mu.Unlock()
	if delay > 0 {
		time.Sleep(delay)
	}

	r.mu.Lock()
	defer r.mu.Unlock()
	if m, ok := v.(map[string]interface{}); ok {
		r.frames = append(r.frames, m)
	} else if env, ok := v.(realtime.SocketEnvelope); ok {
		r.frames = append(r.frames, map[string]interface{}{
			"type":        env.Type,
			"envelope_id": env.EnvelopeID,
			"payload":     env.Payload,
		})
	}
	return nil
}

func (r *recordingSession) events() []map[string]interface{} {
	r.mu.Lock()
	defer r.mu.Unlock()
	var out []map[string]interface{}
	for _, f := range r.frames {
		if f["type"] == "events_api" {
			payload := f["payload"].(map[string]interface{})
			out = append(out, payload["event"].(map[string]interface{}))
		}
	}
	return out
}

func TestHubPerBotRoutingAndMentions(t *testing.T) {
	hub := realtime.NewHub()
	botEcho := domain.BotIdentity{AppID: "A02ECHOBOT", Sub: "spiffe://nuage/ns/pr-1/sa/echo-bot", UserID: "U02ECHOBOT", BotID: "B02ECHOBOT", Name: "echo-bot"}
	botNuage := domain.BotIdentity{AppID: "A01NUAGE", Sub: "spiffe://nuage/host/atelier/bot", UserID: "U01BOT", BotID: "B01BOT", Name: "nuage-bot"}

	echoSess1 := &recordingSession{}
	echoSess2 := &recordingSession{}
	nuageSess := &recordingSession{}

	_, cleanEcho1, err := hub.RegisterSocket(botEcho, echoSess1)
	if err != nil {
		t.Fatalf("RegisterSocket echo1 failed: %v", err)
	}
	defer cleanEcho1()
	_, cleanEcho2, err := hub.RegisterSocket(botEcho, echoSess2)
	if err != nil {
		t.Fatalf("RegisterSocket echo2 failed: %v", err)
	}
	defer cleanEcho2()
	_, cleanNuage, err := hub.RegisterSocket(botNuage, nuageSess)
	if err != nil {
		t.Fatalf("RegisterSocket nuage failed: %v", err)
	}
	defer cleanNuage()

	ch := domain.Channel{ID: domain.ChannelGeneral, Name: "general", IsChannel: true}

	// 1. echo-bot のみメンションした人間投稿 (表示名付き <@U...|label> も含めテスト):
	//    - message は echo-bot に 1 本、nuage-bot に 1 本届く
	//    - app_mention は echo-bot にだけ 1 本届き、nuage-bot には届かない
	delivered := hub.PublishMessageCreated(ch, domain.Message{
		ChannelID: ch.ID,
		TS:        "1700000001.000001",
		UserID:    "U01ALICE",
		Text:      "hello <@U02ECHOBOT|echo-bot>",
	})
	if !delivered {
		t.Fatal("expected delivered=true")
	}

	echoTotal := append(echoSess1.events(), echoSess2.events()...)
	if len(echoTotal) != 2 {
		t.Fatalf("expected 2 events total across echo-bot connections (message + app_mention), got %d: %+v", len(echoTotal), echoTotal)
	}
	echoTypes := map[string]int{}
	for _, ev := range echoTotal {
		echoTypes[ev["type"].(string)]++
	}
	if echoTypes["message"] != 1 || echoTypes["app_mention"] != 1 {
		t.Fatalf("expected 1 message and 1 app_mention for echo-bot, got %+v", echoTypes)
	}

	nuageEvents := nuageSess.events()
	if len(nuageEvents) != 1 || nuageEvents[0]["type"] != "message" {
		t.Fatalf("expected only 1 message event for nuage-bot, got %+v", nuageEvents)
	}

	// 2. 同一 bot に複数本接続がある場合、ラウンドロビンで 1 本ずつに分散し両方へ二重送信しない
	//    さらに bot 投稿時はメンションを含んでも app_mention を生成しない
	prevEcho1 := len(echoSess1.events())
	prevEcho2 := len(echoSess2.events())
	for i := 0; i < 4; i++ {
		hub.PublishMessageCreated(ch, domain.Message{
			ChannelID: ch.ID,
			TS:        "1700000002.00000" + string(rune('1'+i)),
			UserID:    botNuage.UserID,
			BotID:     botNuage.BotID,
			Text:      "bot reply <@U02ECHOBOT>",
		})
	}
	gotEcho1 := len(echoSess1.events()) - prevEcho1
	gotEcho2 := len(echoSess2.events()) - prevEcho2
	if gotEcho1+gotEcho2 != 4 || gotEcho1 == 0 || gotEcho2 == 0 {
		t.Fatalf("expected 4 message events round-robined across echo-bot conns without app_mention, got (%d, %d)", gotEcho1, gotEcho2)
	}

	// 3. 両 bot メンションした人間投稿 -> 両方に app_mention が届く
	prevNuage := len(nuageSess.events())
	prevEchoTotal := len(echoSess1.events()) + len(echoSess2.events())
	hub.PublishMessageCreated(ch, domain.Message{
		ChannelID: ch.ID,
		TS:        "1700000003.000001",
		UserID:    "U01ALICE",
		Text:      "<@U01BOT> <@U02ECHOBOT> both",
	})
	if len(nuageSess.events())-prevNuage != 2 {
		t.Fatalf("expected 2 events (message + app_mention) for nuage-bot, got %d", len(nuageSess.events())-prevNuage)
	}
	if (len(echoSess1.events())+len(echoSess2.events()))-prevEchoTotal != 2 {
		t.Fatalf("expected 2 events (message + app_mention) for echo-bot, got %d", (len(echoSess1.events())+len(echoSess2.events()))-prevEchoTotal)
	}
}

func TestHubSlowBotDoesNotBlockOtherBotsAndCleansPendingAcks(t *testing.T) {
	now := time.Date(2026, 11, 28, 2, 0, 0, 0, time.UTC)
	var mu sync.Mutex
	cur := now
	nowFn := func() time.Time {
		mu.Lock()
		defer mu.Unlock()
		return cur
	}

	hub := realtime.NewHub(
		realtime.WithSendWaitTimeout(80*time.Millisecond),
		realtime.WithHubNowFunc(nowFn),
	)

	// U01BOT は先頭ソートで先に並ぶが SendJSON が遅い、U02ECHOBOT は即座に応答する
	slowBot := domain.BotIdentity{Sub: "spiffe://nuage/host/atelier/bot", UserID: "U01BOT", BotID: "B01BOT", Name: "nuage-bot"}
	fastBot := domain.BotIdentity{Sub: "spiffe://nuage/ns/pr-1/sa/echo-bot", UserID: "U02ECHOBOT", BotID: "B02ECHOBOT", Name: "echo-bot"}

	slowSess := &recordingSession{}
	fastSess := &recordingSession{}

	_, cleanSlow, err := hub.RegisterSocket(slowBot, slowSess)
	if err != nil {
		t.Fatalf("RegisterSocket slow failed: %v", err)
	}
	_, cleanFast, err := hub.RegisterSocket(fastBot, fastSess)
	if err != nil {
		t.Fatalf("RegisterSocket fast failed: %v", err)
	}
	defer cleanFast()

	slowSess.mu.Lock()
	slowSess.delay = 400 * time.Millisecond
	slowSess.mu.Unlock()

	ch := domain.Channel{ID: domain.ChannelGeneral, Name: "general", IsChannel: true}
	start := time.Now()
	delivered := hub.PublishMessageCreated(ch, domain.Message{
		ChannelID: ch.ID,
		TS:        "1700000010.000001",
		UserID:    "U01ALICE",
		Text:      "test isolation",
	})
	elapsed := time.Since(start)

	if !delivered {
		t.Fatal("expected delivered=true from fast bot")
	}
	if elapsed >= 250*time.Millisecond {
		t.Fatalf("PublishMessageCreated blocked too long by slow bot: %v", elapsed)
	}
	if len(fastSess.events()) != 1 {
		t.Fatalf("expected fast bot to receive message without waiting for slow bot, got %d", len(fastSess.events()))
	}

	// slowBot の SendJSON 完了を待ち、切断時に pendingAcks が回収されること
	time.Sleep(450 * time.Millisecond)
	if hub.PendingAckCount() != 2 {
		t.Fatalf("expected 2 pending acks before disconnect, got %d", hub.PendingAckCount())
	}
	cleanSlow()
	if hub.PendingAckCount() != 1 {
		t.Fatalf("expected slow bot pending ack to be cleaned on disconnect, got %d", hub.PendingAckCount())
	}

	// 期限切れの pendingAcks も回収されること
	mu.Lock()
	cur = cur.Add(65 * time.Second)
	mu.Unlock()
	_, _ = hub.HandleAck([]byte(`{"envelope_id":"env-unknown"}`))
	if hub.PendingAckCount() != 0 {
		t.Fatalf("expected expired pending ack to be pruned, got %d", hub.PendingAckCount())
	}
}

func TestHubAppIDDMIsolationAndPerBotStatus(t *testing.T) {
	hub := realtime.NewHub()
	botEcho := domain.BotIdentity{AppID: "A02ECHOBOT", Sub: "spiffe://nuage/ns/pr-1/sa/echo-bot", UserID: "U02ECHOBOT", BotID: "B02ECHOBOT", Name: "echo-bot"}
	botNuage := domain.BotIdentity{AppID: "A01NUAGE", Sub: "spiffe://nuage/host/atelier/bot", UserID: "U01BOT", BotID: "B01BOT", Name: "nuage-bot"}

	browserCh, cancelBrowser := hub.SubscribeBrowser("U01ALICE")
	defer cancelBrowser()

	echoSess1 := &recordingSession{}
	echoSess2 := &recordingSession{}
	nuageSess := &recordingSession{}

	// 1. bot ごとの接続・切断に応じて bot_status SSE が個別発火し、同一 bot の 2 本目は重複発火しない
	_, cleanEcho1, err := hub.RegisterSocket(botEcho, echoSess1)
	if err != nil {
		t.Fatalf("RegisterSocket echo1 failed: %v", err)
	}
	ev1 := <-browserCh
	if ev1.Type != domain.BrowserEventBotStatus || ev1.BotStatus == nil ||
		ev1.BotStatus.UserID != "U02ECHOBOT" || ev1.BotStatus.BotID != "B02ECHOBOT" || !ev1.BotStatus.Online {
		t.Fatalf("unexpected bot_status on echo1 connect: %+v", ev1)
	}

	_, cleanEcho2, err := hub.RegisterSocket(botEcho, echoSess2)
	if err != nil {
		t.Fatalf("RegisterSocket echo2 failed: %v", err)
	}
	select {
	case unexpected := <-browserCh:
		t.Fatalf("did not expect duplicate bot_status on echo2 connect: %+v", unexpected)
	case <-time.After(30 * time.Millisecond):
	}

	_, cleanNuage, err := hub.RegisterSocket(botNuage, nuageSess)
	if err != nil {
		t.Fatalf("RegisterSocket nuage failed: %v", err)
	}
	ev2 := <-browserCh
	if ev2.Type != domain.BrowserEventBotStatus || ev2.BotStatus == nil ||
		ev2.BotStatus.UserID != "U01BOT" || !ev2.BotStatus.Online {
		t.Fatalf("unexpected bot_status on nuage connect: %+v", ev2)
	}

	// hello.connection_info.app_id が接続ごとの AppID であること
	if echoSess1.frames[0]["connection_info"].(map[string]interface{})["app_id"] != "A02ECHOBOT" {
		t.Fatalf("expected echo hello app_id A02ECHOBOT, got %+v", echoSess1.frames[0])
	}
	if nuageSess.frames[0]["connection_info"].(map[string]interface{})["app_id"] != "A01NUAGE" {
		t.Fatalf("expected nuage hello app_id A01NUAGE, got %+v", nuageSess.frames[0])
	}

	// 2. DM 投稿はその DM の相手 bot にだけ配送され、他 bot へ誤配信されない + api_app_id がアプリ別であること
	echoDM := domain.Channel{
		ID:          domain.DMChannelID("U01ALICE", botEcho.UserID),
		IsIM:        true,
		DMUserID:    "U01ALICE",
		DMBotUserID: botEcho.UserID,
	}
	delivered := hub.PublishMessageCreated(echoDM, domain.Message{
		ChannelID: echoDM.ID,
		TS:        "1700000100.000001",
		UserID:    "U01ALICE",
		Text:      "dm only for echo",
	})
	if !delivered {
		t.Fatal("expected DM message to be delivered to echo-bot")
	}

	echoTotal := append(echoSess1.events(), echoSess2.events()...)
	if len(echoTotal) != 1 || echoTotal[0]["text"] != "dm only for echo" {
		t.Fatalf("expected echo-bot to receive 1 DM message, got %+v", echoTotal)
	}
	if len(nuageSess.events()) != 0 {
		t.Fatalf("nuage-bot must not receive echo-bot's DM, got %+v", nuageSess.events())
	}

	// api_app_id の確認
	var echoEnvAppID string
	for _, s := range []*recordingSession{echoSess1, echoSess2} {
		for _, f := range s.frames {
			if f["type"] == "events_api" {
				echoEnvAppID = f["payload"].(map[string]interface{})["api_app_id"].(string)
			}
		}
	}
	if echoEnvAppID != "A02ECHOBOT" {
		t.Fatalf("expected api_app_id A02ECHOBOT, got %q", echoEnvAppID)
	}

	// 3. echo1 切断だけでは echo2 が残るため offline にならず、echo2 も切れて初めて offline イベントが飛ぶ
	cleanEcho1()
	if !hub.IsBotOnline("U02ECHOBOT") {
		t.Fatal("expected echo-bot to remain online while echo2 is connected")
	}
	cleanEcho2()
	// browserCh には DM message_created が 1 つ入っているので先に読み飛ばす
	msgEv := <-browserCh
	if msgEv.Type != domain.BrowserEventMessageCreated {
		t.Fatalf("expected message_created before offline event, got %+v", msgEv)
	}
	offEv := <-browserCh
	if offEv.Type != domain.BrowserEventBotStatus || offEv.BotStatus == nil ||
		offEv.BotStatus.UserID != "U02ECHOBOT" || offEv.BotStatus.Online {
		t.Fatalf("expected offline bot_status for echo-bot, got %+v", offEv)
	}
	if !hub.IsBotOnline("U01BOT") {
		t.Fatal("expected nuage-bot to remain online")
	}
	cleanNuage()
	offNuage := <-browserCh
	if offNuage.Type != domain.BrowserEventBotStatus || offNuage.BotStatus == nil ||
		offNuage.BotStatus.UserID != "U01BOT" || offNuage.BotStatus.Online {
		t.Fatalf("expected offline bot_status for nuage-bot, got %+v", offNuage)
	}
}
