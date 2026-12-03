package usecase_test

import (
	"context"
	"errors"
	"testing"

	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/domain"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/postgres"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/postgrestest"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/realtime"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/usecase"
)

func TestChatUsecase_MultiBotPostUpdateBootstrapAndDMIsolation(t *testing.T) {
	dsn := postgrestest.CreateTestDSN(t)
	if err := postgres.MigrateUp(dsn); err != nil {
		t.Fatalf("MigrateUp failed: %v", err)
	}
	db, err := postgres.InitDB(dsn)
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
	sender := &recordingSender{}
	chatUC := usecase.NewChatUsecase(db, db, db, hub, hub, sender, bots...)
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
	if sender.count() != 3 || len(sender.broadcasts) != 0 || len(sender.userPayloads) != 0 {
		t.Fatalf("expected 3 BroadcastToChannel pushes, got channel=%d broadcasts=%d user=%d", sender.count(), len(sender.broadcasts), len(sender.userPayloads))
	}
	for i := 0; i < 2; i++ {
		if ch := sender.channelPushes[i].channel; ch.ID != domain.ChannelGeneral || ch.IsIM || ch.DMUserID != "" {
			t.Fatalf("public bot post %d: unexpected channel %+v", i, ch)
		}
	}
	if ch := sender.channelPushes[2].channel; ch.ID != echoDM || !ch.IsIM || ch.DMUserID != user.ID {
		t.Fatalf("DM bot post: unexpected channel %+v", ch)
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
	dsn := postgrestest.CreateTestDSN(t)
	if err := postgres.MigrateUp(dsn); err != nil {
		t.Fatalf("MigrateUp failed: %v", err)
	}
	db, err := postgres.InitDB(dsn)
	if err != nil {
		t.Fatalf("InitDB failed: %v", err)
	}
	defer db.Close()

	user := domain.User{ID: "U01ALICE", Name: "alice", DisplayName: "Alice", PassphraseHash: "$2a$04$dummy"}
	if err := db.EnsureUserChannels([]domain.User{user}, nil); err != nil {
		t.Fatalf("EnsureUserChannels(nil) failed: %v", err)
	}

	hub := realtime.NewHub()
	chatUC := usecase.NewChatUsecase(db, db, db, hub, hub, &recordingSender{})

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

func TestChatUsecase_DMVisibilityAndSearchFilters(t *testing.T) {
	dsn := postgrestest.CreateTestDSN(t)
	if err := postgres.MigrateUp(dsn); err != nil {
		t.Fatalf("MigrateUp failed: %v", err)
	}
	db, err := postgres.InitDB(dsn)
	if err != nil {
		t.Fatalf("InitDB failed: %v", err)
	}
	defer db.Close()

	botEcho := domain.BotIdentity{AppID: "A02ECHOBOT", Sub: "spiffe://nuage/ns/pr-1/sa/echo-bot", UserID: "U02ECHOBOT", BotID: "B02ECHOBOT", Name: "echo-bot", DisplayName: "Echo Bot"}
	botNuage := domain.BotIdentity{AppID: "A01NUAGE", Sub: "spiffe://nuage/host/atelier/bot", UserID: "U01BOT", BotID: "B01BOT", Name: "nuage-bot", DisplayName: "nuage-bot"}
	user := domain.User{ID: "U01ALICE", Name: "alice", DisplayName: "Alice", PassphraseHash: "$2a$04$dummy"}

	// 初期状態では両 bot の DM を作成し、それぞれへメッセージを保存する
	if err := db.EnsureUserChannels([]domain.User{user}, []domain.BotIdentity{botEcho, botNuage}); err != nil {
		t.Fatalf("EnsureUserChannels failed: %v", err)
	}
	dmEcho := domain.DMChannelID(user.ID, botEcho.UserID)
	dmNuage := domain.DMChannelID(user.ID, botNuage.UserID)
	if _, err := db.CreateMessage(domain.CreateMessageParams{
		ChannelID: dmEcho,
		UserID:    botEcho.UserID,
		BotID:     botEcho.BotID,
		Username:  botEcho.Name,
		Text:      "filter-token echo secret",
	}); err != nil {
		t.Fatalf("CreateMessage echo DM failed: %v", err)
	}
	if _, err := db.CreateMessage(domain.CreateMessageParams{
		ChannelID: dmNuage,
		UserID:    botNuage.UserID,
		BotID:     botNuage.BotID,
		Username:  botNuage.Name,
		Text:      "filter-token nuage secret",
	}); err != nil {
		t.Fatalf("CreateMessage nuage DM failed: %v", err)
	}

	// echo-bot を YAML から外して nuage-bot だけで起動した場合を模擬
	hub := realtime.NewHub()
	chatOnlyNuage := usecase.NewChatUsecase(db, db, db, hub, hub, &recordingSender{}, botNuage)

	boot, err := chatOnlyNuage.Bootstrap(user)
	if err != nil {
		t.Fatalf("Bootstrap failed: %v", err)
	}
	for _, ch := range boot.Channels {
		if ch.ID == dmEcho {
			t.Fatalf("removed bot's DM (%s) must be hidden from Bootstrap", dmEcho)
		}
	}

	chs, err := chatOnlyNuage.ListChannelsForUser(user.ID)
	if err != nil {
		t.Fatalf("ListChannelsForUser failed: %v", err)
	}
	var seenNuageDM bool
	for _, ch := range chs {
		if ch.ID == dmEcho {
			t.Fatalf("removed bot's DM (%s) must be hidden from ListChannelsForUser", dmEcho)
		}
		if ch.ID == dmNuage {
			seenNuageDM = true
		}
	}
	if !seenNuageDM {
		t.Fatalf("expected active bot DM (%s) in ListChannelsForUser", dmNuage)
	}

	// Search でも外された bot の DM メッセージは除外され、登録済み bot の DM だけ返る
	searchRes, err := chatOnlyNuage.Search(user.ID, "filter-token", "", 20)
	if err != nil {
		t.Fatalf("Search failed: %v", err)
	}
	if len(searchRes) != 1 || searchRes[0].ChannelID != dmNuage {
		t.Fatalf("expected only active bot DM in search results, got %+v", searchRes)
	}

	// 0 件起動時は登録済み bot が 0 のため全 DM が検索・一覧から除外される
	chatZero := usecase.NewChatUsecase(db, db, db, hub, hub, &recordingSender{})
	zeroSearch, err := chatZero.Search(user.ID, "filter-token", "", 20)
	if err != nil {
		t.Fatalf("Search(zero bots) failed: %v", err)
	}
	if len(zeroSearch) != 0 {
		t.Fatalf("expected 0 DM search results with 0 bots, got %+v", zeroSearch)
	}

	// 旧形式 (dm_bot_user_id == '') の DM チャンネルが DB に残っていても、Bootstrap・ListChannelsForUser・Search に出ないこと
	legacyCh := domain.Channel{ID: "D01ALICE", Name: "dm-alice", IsIM: true, DMUserID: user.ID, DMBotUserID: ""}
	legacyRepo := &legacyDMRepoWrapper{
		ChannelRepository: db,
		MessageRepository: db,
		legacyCh:          legacyCh,
		legacyMsg: domain.Message{
			ChannelID: "D01ALICE",
			TS:        "1700000001.000001",
			UserID:    user.ID,
			Username:  user.DisplayName,
			Text:      "filter-token legacy-dm",
		},
	}
	chatWithLegacy := usecase.NewChatUsecase(legacyRepo, legacyRepo, db, hub, hub, &recordingSender{}, botNuage)

	bootLegacy, err := chatWithLegacy.Bootstrap(user)
	if err != nil {
		t.Fatalf("Bootstrap(legacy) failed: %v", err)
	}
	for _, ch := range bootLegacy.Channels {
		if ch.ID == "D01ALICE" {
			t.Fatalf("legacy DM channel must be hidden from Bootstrap, got %+v", ch)
		}
	}
	chsLegacy, err := chatWithLegacy.ListChannelsForUser(user.ID)
	if err != nil {
		t.Fatalf("ListChannelsForUser(legacy) failed: %v", err)
	}
	for _, ch := range chsLegacy {
		if ch.ID == "D01ALICE" {
			t.Fatalf("legacy DM channel must be hidden from ListChannelsForUser, got %+v", ch)
		}
	}
	searchLegacy, err := chatWithLegacy.Search(user.ID, "filter-token", "", 20)
	if err != nil {
		t.Fatalf("Search(legacy) failed: %v", err)
	}
	for _, r := range searchLegacy {
		if r.ChannelID == "D01ALICE" {
			t.Fatalf("legacy DM message must be hidden from Search, got %+v", r)
		}
	}
}

type legacyDMRepoWrapper struct {
	usecase.ChannelRepository
	usecase.MessageRepository
	legacyCh  domain.Channel
	legacyMsg domain.Message
}

func (w *legacyDMRepoWrapper) ListChannelsForUser(userID string) ([]domain.Channel, error) {
	chs, err := w.ChannelRepository.ListChannelsForUser(userID)
	if err != nil {
		return nil, err
	}
	return append(chs, w.legacyCh), nil
}

func (w *legacyDMRepoWrapper) SearchMessages(query, channelID, userID string, limit int) ([]domain.SearchResult, error) {
	res, err := w.MessageRepository.SearchMessages(query, channelID, userID, limit)
	if err != nil {
		return nil, err
	}
	return append(res, domain.SearchResult{
		ChannelID:   w.legacyCh.ID,
		ChannelName: w.legacyCh.Name,
		IsIM:        true,
		DMBotUserID: "",
		Message:     w.legacyMsg,
	}), nil
}
