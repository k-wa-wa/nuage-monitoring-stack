package domain

import (
	"reflect"
	"testing"
)

func TestMentionsAndDMChannelID(t *testing.T) {
	bots := []BotIdentity{
		{AppID: "A02ECHOBOT", Sub: "spiffe://nuage/ns/pr-1/sa/echo-bot", UserID: "U02ECHOBOT", BotID: "B02ECHOBOT", Name: "echo-bot", DisplayName: "Echo Bot"},
		{AppID: "A01NUAGE", Sub: "spiffe://nuage/host/atelier/bot", UserID: "U01BOT", BotID: "B01BOT", Name: "nuage-bot", DisplayName: "nuage-bot"},
	}

	// @bot 省略形は正規化されず、登録された @<app.name> のみ <@U...> へ変換される
	gotText := NormalizeBotMentions("ping @bot and @nuage-bot and @ECHO-BOT plus user@nuage-bot.example", bots)
	wantText := "ping @bot and <@U01BOT> and <@U02ECHOBOT> plus user@nuage-bot.example"
	if gotText != wantText {
		t.Fatalf("got %q, want %q", gotText, wantText)
	}

	// bot 0 件時はそのまま返す
	if gotEmpty := NormalizeBotMentions("ping @nuage-bot @bot", nil); gotEmpty != "ping @nuage-bot @bot" {
		t.Fatalf("expected unchanged text when no bots, got %q", gotEmpty)
	}

	ids := ExtractMentionedUserIDs("hi <@U02ECHOBOT> and <@U01BOT|nuage-bot> and <@U02ECHOBOT>!")
	wantIDs := []string{"U02ECHOBOT", "U01BOT"}
	if !reflect.DeepEqual(ids, wantIDs) {
		t.Fatalf("ExtractMentionedUserIDs = %v, want %v", ids, wantIDs)
	}

	if got := DMChannelID("U01ALICE", "U01BOT"); got != "D01ALICE-U01BOT" {
		t.Fatalf("DMChannelID = %q, want D01ALICE-U01BOT", got)
	}
	if got := DMChannelID("U01ALICE", "U02ECHOBOT"); got != "D01ALICE-U02ECHOBOT" {
		t.Fatalf("DMChannelID = %q, want D01ALICE-U02ECHOBOT", got)
	}
}
