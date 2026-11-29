package usecase_test

import (
	"context"
	"errors"
	"path/filepath"
	"testing"

	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/domain"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/realtime"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/sqlite"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/usecase"
)

func TestChatUsecase_MultiBotPostUpdateBootstrapAndDMIsolation(t *testing.T) {
	db, err := sqlite.InitDB(filepath.Join(t.TempDir(), "chat_uc.db"))
	if err != nil {
		t.Fatalf("InitDB failed: %v", err)
	}
	defer db.Close()

	botEcho := domain.BotIdentity{AppID: "A02ECHOBOT", Sub: "spiffe://nuage/ns/pr-1/sa/echo-bot", UserID: "U02ECHOBOT", BotID: "B02ECHOBOT", Name: "echo-bot", DisplayName: "Echo Bot"}
	botNuage := domain.BotIdentity{AppID: "A01NUAGE", Sub: "spiffe://nuage/host/atelier/bot", UserID: "U01BOT", BotID: "B01BOT", Name: "nuage-bot", DisplayName: "nuage-bot"}
	bots := []domain.BotIdentity{botEcho, botNuage}

	user := domain.User{ID: "U01ALICE", Name: "alice", DisplayName: "Alice", PassphraseHash: "$2a$04$dummy"}
	if err := db.EnsureUserChannels([]domain.User{user}, bots); err != nil {
		t.Fatalf("EnsureUserChannels failed: %v", err)
	}

	hub := realtime.NewHub()
	chatUC := usecase.NewChatUsecase(db, db, hub, hub, &recordingSender{}, bots...)
	ctx := context.Background()

	// Bootstrap は登録された全 bot とそれぞれの DM チャンネルを返す
	boot, err := chatUC.Bootstrap(user)
	if err != nil {
		t.Fatalf("Bootstrap failed: %v", err)
	}
	if len(boot.Bots) != 2 {
		t.Fatalf("expected 2 bots in Bootstrap, got %+v", boot.Bots)
	}
	if boot.Bots[0].ID != "B02ECHOBOT" || boot.Bots[0].UserID != "U02ECHOBOT" || boot.Bots[0].DisplayName != "Echo Bot" {
		t.Fatalf("unexpected bot 0 in Bootstrap: %+v", boot.Bots[0])
	}
	if boot.Bots[1].ID != "B01BOT" || boot.Bots[1].UserID != "U01BOT" || boot.Bots[1].DisplayName != "nuage-bot" {
		t.Fatalf("unexpected bot 1 in Bootstrap: %+v", boot.Bots[1])
	}

	var dmCount int
	for _, ch := range boot.Channels {
		if ch.IsIM {
			dmCount++
		}
	}
	if dmCount != 2 {
		t.Fatalf("expected 2 DM channels for 2 bots, got %d", dmCount)
	}

	// 各 bot が投稿するとそれぞれの UserID / BotID / Name が記録される
	echoMsg, err := chatUC.PostBotMessage(ctx, botEcho, domain.ChannelGeneral, "", "", "hello from echo", "")
	if err != nil {
		t.Fatalf("PostBotMessage echo failed: %v", err)
	}
	if echoMsg.UserID != "U02ECHOBOT" || echoMsg.BotID != "B02ECHOBOT" || echoMsg.Username != "echo-bot" {
		t.Fatalf("unexpected echo message author: %+v", echoMsg)
	}

	nuageMsg, err := chatUC.PostBotMessage(ctx, botNuage, domain.ChannelGeneral, "", "", "hello from nuage", "")
	if err != nil {
		t.Fatalf("PostBotMessage nuage failed: %v", err)
	}
	if nuageMsg.UserID != "U01BOT" || nuageMsg.BotID != "B01BOT" || nuageMsg.Username != "nuage-bot" {
		t.Fatalf("unexpected nuage message author: %+v", nuageMsg)
	}

	// @bot 省略形は置換されず、@<app.name> のみ <@U...> に正規化される
	humanRes, err := chatUC.PostHumanMessage(ctx, user, domain.ChannelGeneral, "ping @bot and @echo-bot and @nuage-bot", "")
	if err != nil {
		t.Fatalf("PostHumanMessage failed: %v", err)
	}
	if humanRes.Message.Text != "ping @bot and <@U02ECHOBOT> and <@U01BOT>" {
		t.Fatalf("unexpected normalized mention text: %q", humanRes.Message.Text)
	}

	// 自分の投稿は更新可能
	updated, err := chatUC.UpdateBotMessage(ctx, botEcho, domain.ChannelGeneral, echoMsg.TS, "updated by echo", "")
	if err != nil || updated.Text != "updated by echo" {
		t.Fatalf("expected own message update to succeed, got %+v err=%v", updated, err)
	}

	// 他 bot の投稿や人間の投稿は ErrCantUpdateMessage で拒否
	if _, err := chatUC.UpdateBotMessage(ctx, botEcho, domain.ChannelGeneral, nuageMsg.TS, "hijack", ""); !errors.Is(err, usecase.ErrCantUpdateMessage) {
		t.Fatalf("expected ErrCantUpdateMessage updating another bot's message, got %v", err)
	}
	if _, err := chatUC.UpdateBotMessage(ctx, botEcho, domain.ChannelGeneral, humanRes.Message.TS, "hijack", ""); !errors.Is(err, usecase.ErrCantUpdateMessage) {
		t.Fatalf("expected ErrCantUpdateMessage updating human message, got %v", err)
	}

	// DM 隔離: botEcho は自分の DM には投稿できるが、botNuage の DM には投稿・参照できない
	echoDM := domain.DMChannelID(user.ID, botEcho.UserID)
	nuageDM := domain.DMChannelID(user.ID, botNuage.UserID)
	if _, err := chatUC.PostBotMessage(ctx, botEcho, echoDM, "", "", "for alice from echo", ""); err != nil {
		t.Fatalf("expected own DM post to succeed, got %v", err)
	}
	if _, err := chatUC.PostBotMessage(ctx, botEcho, nuageDM, "", "", "cross DM post", ""); !errors.Is(err, usecase.ErrForbidden) {
		t.Fatalf("expected ErrForbidden posting to another bot's DM, got %v", err)
	}
	if _, _, err := chatUC.ListMessagesDescForBot(botEcho, nuageDM, "", "", false, 10); !errors.Is(err, usecase.ErrForbidden) {
		t.Fatalf("expected ErrForbidden listing another bot's DM, got %v", err)
	}
	echoVisible, err := chatUC.ListAllChannelsForBot(botEcho.UserID, true, true)
	if err != nil {
		t.Fatalf("ListAllChannelsForBot failed: %v", err)
	}
	for _, ch := range echoVisible {
		if ch.ID == nuageDM {
			t.Fatalf("echo-bot must not see nuage-bot's DM in conversations.list")
		}
	}
}

func TestChatUsecase_ZeroBots(t *testing.T) {
	db, err := sqlite.InitDB(filepath.Join(t.TempDir(), "chat_zero.db"))
	if err != nil {
		t.Fatalf("InitDB failed: %v", err)
	}
	defer db.Close()

	user := domain.User{ID: "U01ALICE", Name: "alice", DisplayName: "Alice", PassphraseHash: "$2a$04$dummy"}
	if err := db.EnsureUserChannels([]domain.User{user}, nil); err != nil {
		t.Fatalf("EnsureUserChannels(nil) failed: %v", err)
	}

	hub := realtime.NewHub()
	chatUC := usecase.NewChatUsecase(db, db, hub, hub, &recordingSender{})

	boot, err := chatUC.Bootstrap(user)
	if err != nil {
		t.Fatalf("Bootstrap failed: %v", err)
	}
	if len(boot.Bots) != 0 {
		t.Fatalf("expected 0 bots, got %+v", boot.Bots)
	}
	for _, ch := range boot.Channels {
		if ch.IsIM {
			t.Fatalf("expected no DM channels when 0 bots registered, got %+v", ch)
		}
	}
}
