using System.ComponentModel.DataAnnotations;

namespace Quizeree.Api.Models
{
    public class Answer : AuditableEntity
    {
        [Required]
        public string AnswerText { get; set; }
    }
}
