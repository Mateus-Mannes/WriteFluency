using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace WriteFluency.Users.WebApi.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddPracticeReminders : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "PracticeReminderEmailsEnabled",
                table: "AspNetUsers",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "PracticeReminderEmailsUpdatedAtUtc",
                table: "AspNetUsers",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "PracticeReminderCampaigns",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    UserId = table.Column<string>(type: "text", nullable: false),
                    SourceExerciseId = table.Column<long>(type: "bigint", nullable: false),
                    RecommendedExerciseId = table.Column<long>(type: "bigint", nullable: false),
                    RecommendationId = table.Column<Guid>(type: "uuid", nullable: false),
                    AlgorithmVersion = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    Status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    OptedInAtUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    CreatedAtUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    UpdatedAtUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    CancelledAtUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    CancellationReason = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    ClickedAtUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_PracticeReminderCampaigns", x => x.Id);
                    table.ForeignKey(
                        name: "FK_PracticeReminderCampaigns_AspNetUsers_UserId",
                        column: x => x.UserId,
                        principalTable: "AspNetUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "PracticeReminderDeliveries",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    CampaignId = table.Column<Guid>(type: "uuid", nullable: false),
                    Sequence = table.Column<int>(type: "integer", nullable: false),
                    DueAtUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    Status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    AttemptCount = table.Column<int>(type: "integer", nullable: false),
                    NextAttemptAtUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    ProcessingLeaseToken = table.Column<Guid>(type: "uuid", nullable: true),
                    ProcessingLeaseUntilUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    CreatedAtUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    UpdatedAtUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    SentAtUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    FailedAtUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    LastError = table.Column<string>(type: "character varying(2000)", maxLength: 2000, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_PracticeReminderDeliveries", x => x.Id);
                    table.ForeignKey(
                        name: "FK_PracticeReminderDeliveries_PracticeReminderCampaigns_Campai~",
                        column: x => x.CampaignId,
                        principalTable: "PracticeReminderCampaigns",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_PracticeReminderCampaigns_UserId",
                table: "PracticeReminderCampaigns",
                column: "UserId",
                unique: true,
                filter: "\"Status\" = 'scheduled'");

            migrationBuilder.CreateIndex(
                name: "IX_PracticeReminderCampaigns_UserId_CreatedAtUtc",
                table: "PracticeReminderCampaigns",
                columns: new[] { "UserId", "CreatedAtUtc" });

            migrationBuilder.CreateIndex(
                name: "IX_PracticeReminderDeliveries_CampaignId_Sequence",
                table: "PracticeReminderDeliveries",
                columns: new[] { "CampaignId", "Sequence" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_PracticeReminderDeliveries_ProcessingLeaseUntilUtc",
                table: "PracticeReminderDeliveries",
                column: "ProcessingLeaseUntilUtc");

            migrationBuilder.CreateIndex(
                name: "IX_PracticeReminderDeliveries_Status_NextAttemptAtUtc_DueAtUtc",
                table: "PracticeReminderDeliveries",
                columns: new[] { "Status", "NextAttemptAtUtc", "DueAtUtc" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "PracticeReminderDeliveries");

            migrationBuilder.DropTable(
                name: "PracticeReminderCampaigns");

            migrationBuilder.DropColumn(
                name: "PracticeReminderEmailsEnabled",
                table: "AspNetUsers");

            migrationBuilder.DropColumn(
                name: "PracticeReminderEmailsUpdatedAtUtc",
                table: "AspNetUsers");
        }
    }
}
